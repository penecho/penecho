"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const JSZip = require("jszip");
const sharp = require("sharp");

const {
  extractPptx,
  unpackPptxToDir,
  unpackedDirFor,
  unpackedKeyFor,
  formatSlideForReader,
} = require("../../modules/documents/pptx-extract.js");
const {
  resolveCacheDir,
  ensureWritableCacheDir,
  touchCacheEntry,
  sweepCacheBucket,
} = require("../../packages/platform/temp-cache.js");
const slides = require("../../modules/design/slides.js");
const { makePicture, checkPicture, slideUnchanged } = require("../../modules/projects/canvas-file.js");
const { Service } = require("../../modules/lines/service.js");

async function buildSamplePptx({ bigPng = null, logoPng = null } = {}) {
  const zip = new JSZip();
  const contentPng = bigPng || await sharp({
    create: { width: 64, height: 48, channels: 4, background: { r: 20, g: 120, b: 220, alpha: 1 } },
  }).png().toBuffer();
  const masterLogo = logoPng || await sharp({
    create: { width: 32, height: 16, channels: 4, background: { r: 10, g: 160, b: 90, alpha: 1 } },
  }).png().toBuffer();

  zip.file("docProps/core.xml", `<?xml version="1.0" encoding="UTF-8"?>
    <cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
      <dc:title>Quarterly Review</dc:title>
      <dc:creator>PenEcho QA</dc:creator>
    </cp:coreProperties>`);

  zip.file("ppt/presentation.xml", `<?xml version="1.0" encoding="UTF-8"?>
    <p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <p:sldIdLst>
        <p:sldId id="256" r:id="rId1"/>
        <p:sldId id="257" r:id="rId2"/>
        <p:sldId id="258" r:id="rId3"/>
      </p:sldIdLst>
      <p:sldSz cx="12192000" cy="6858000"/>
    </p:presentation>`);

  zip.file("ppt/_rels/presentation.xml.rels", `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
      <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
      <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide3.xml"/>
    </Relationships>`);

  // Slide Master + Layouts (master holds logo image1.png; layout2 holds closing text)
  zip.file("ppt/slideMasters/slideMaster1.xml", `<?xml version="1.0" encoding="UTF-8"?>
    <p:sldMaster xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
    </p:sldMaster>`);
  zip.file("ppt/slideMasters/_rels/slideMaster1.xml.rels", `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rIdLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/>
    </Relationships>`);

  zip.file("ppt/slideLayouts/slideLayout1.xml", `<?xml version="1.0" encoding="UTF-8"?>
    <p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <p:cSld name="Content"><p:spTree>
        <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
        <p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
          <p:spPr><a:xfrm><a:off x="609600" y="342900"/><a:ext cx="10972800" cy="685800"/></a:xfrm></p:spPr>
        </p:sp>
      </p:spTree></p:cSld>
    </p:sldLayout>`);
  zip.file("ppt/slideLayouts/_rels/slideLayout1.xml.rels", `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rIdM" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
    </Relationships>`);

  zip.file("ppt/slideLayouts/slideLayout2.xml", `<?xml version="1.0" encoding="UTF-8"?>
    <p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <p:cSld name="Closing"><p:spTree>
        <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
        <p:sp><p:nvSpPr><p:cNvPr id="3" name="Thanks"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
          <p:spPr><a:xfrm><a:off x="1219200" y="2743200"/><a:ext cx="9753600" cy="1371600"/></a:xfrm></p:spPr>
          <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>THANK YOU</a:t></a:r></a:p></p:txBody>
        </p:sp>
      </p:spTree></p:cSld>
    </p:sldLayout>`);
  zip.file("ppt/slideLayouts/_rels/slideLayout2.xml.rels", `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rIdM" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
    </Relationships>`);

  // Slide 1: Placeholder title + Grouped callout + Table with merged header + Content image + Hidden think-cell OLE
  zip.file("ppt/slides/slide1.xml", `<?xml version="1.0" encoding="UTF-8"?>
    <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <p:cSld><p:spTree>
        <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
        <p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/>
          <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="2800" b="1"/><a:t>Revenue Growth Summary</a:t></a:r></a:p></p:txBody>
        </p:sp>
        <p:grpSp>
          <p:nvGrpSpPr><p:cNvPr id="10" name="Callout Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
          <p:grpSpPr><a:xfrm><a:off x="6096000" y="1371600"/><a:ext cx="4876800" cy="1371600"/><a:chOff x="0" y="0"/><a:chExt cx="2438400" cy="685800"/></a:xfrm></p:grpSpPr>
          <p:sp><p:nvSpPr><p:cNvPr id="11" name="Badge"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
            <p:spPr><a:xfrm><a:off x="243840" y="137160"/><a:ext cx="1219200" cy="342900"/></a:xfrm></p:spPr>
            <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Grouped KPI +28%</a:t></a:r></a:p></p:txBody>
          </p:sp>
        </p:grpSp>
        <p:graphicFrame>
          <p:nvGraphicFramePr><p:cNvPr id="12" name="Summary Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
          <p:xfrm><a:off x="609600" y="1371600"/><a:ext cx="4876800" cy="2057400"/></p:xfrm>
          <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">
            <a:tbl>
              <a:tblGrid><a:gridCol w="2438400"/><a:gridCol w="2438400"/></a:tblGrid>
              <a:tr h="400000">
                <a:tc gridSpan="2"><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>FY25 Metrics</a:t></a:r></a:p></a:txBody></a:tc>
                <a:tc hMerge="1"><a:txBody><a:bodyPr/><a:lstStyle/><a:p/></a:txBody></a:tc>
              </a:tr>
              <a:tr h="400000">
                <a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Region</a:t></a:r></a:p></a:txBody></a:tc>
                <a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Share</a:t></a:r></a:p></a:txBody></a:tc>
              </a:tr>
              <a:tr h="400000">
                <a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>APAC</a:t></a:r></a:p></a:txBody></a:tc>
                <a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>42.5%</a:t></a:r></a:p></a:txBody></a:tc>
              </a:tr>
            </a:tbl>
          </a:graphicData></a:graphic>
        </p:graphicFrame>
        <p:pic>
          <p:nvPicPr><p:cNvPr id="13" name="Product Shot" descr="Dashboard screenshot"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>
          <p:blipFill><a:blip r:embed="rIdImg"/></p:blipFill>
          <p:spPr><a:xfrm><a:off x="6096000" y="3429000"/><a:ext cx="4876800" cy="2743200"/></a:xfrm></p:spPr>
        </p:pic>
        <p:graphicFrame>
          <p:nvGraphicFramePr><p:cNvPr id="99" name="think-cell data - do not delete" hidden="1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
          <p:xfrm><a:off x="100" y="100"/><a:ext cx="100" cy="100"/></p:xfrm>
          <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/presentationml/2006/ole">
            <p:oleObj r:id="rIdOle" progId="TCLayout.ActiveDocument.1"><p:pic><p:blipFill><a:blip r:embed="rIdOleImg"/></p:blipFill></p:pic></p:oleObj>
          </a:graphicData></a:graphic>
        </p:graphicFrame>
      </p:spTree></p:cSld>
    </p:sld>`);
  zip.file("ppt/slides/_rels/slide1.xml.rels", `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rIdL" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
      <Relationship Id="rIdImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image2.png"/>
      <Relationship Id="rIdOleImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image3.emf"/>
      <Relationship Id="rIdOle" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject" Target="../embeddings/oleObject1.bin"/>
      <Relationship Id="rIdN" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/>
    </Relationships>`);
  zip.file("ppt/notesSlides/notesSlide1.xml", `<?xml version="1.0" encoding="UTF-8"?>
    <p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Highlight APAC momentum.</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
    </p:notes>`);

  // Slide 2: Chart with missing categories + Scatter chart + SmartArt hierarchy
  zip.file("ppt/slides/slide2.xml", `<?xml version="1.0" encoding="UTF-8"?>
    <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram">
      <p:cSld><p:spTree>
        <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
        <p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/>
          <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Charts &amp; SmartArt</a:t></a:r></a:p></p:txBody>
        </p:sp>
        <p:graphicFrame>
          <p:nvGraphicFramePr><p:cNvPr id="3" name="Bar Chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
          <p:xfrm><a:off x="609600" y="1371600"/><a:ext cx="4876800" cy="4114800"/></p:xfrm>
          <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rIdCh1"/></a:graphicData></a:graphic>
        </p:graphicFrame>
        <p:graphicFrame>
          <p:nvGraphicFramePr><p:cNvPr id="4" name="Scatter Chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
          <p:xfrm><a:off x="6096000" y="1371600"/><a:ext cx="4876800" cy="2057400"/></p:xfrm>
          <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rIdCh2"/></a:graphicData></a:graphic>
        </p:graphicFrame>
        <p:graphicFrame>
          <p:nvGraphicFramePr><p:cNvPr id="5" name="Patient Tree"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
          <p:xfrm><a:off x="6096000" y="3771900"/><a:ext cx="4876800" cy="2057400"/></p:xfrm>
          <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"><dgm:relIds r:dm="rIdDgm"/></a:graphicData></a:graphic>
        </p:graphicFrame>
      </p:spTree></p:cSld>
    </p:sld>`);
  zip.file("ppt/slides/_rels/slide2.xml.rels", `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rIdL" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
      <Relationship Id="rIdCh1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/>
      <Relationship Id="rIdCh2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart2.xml"/>
      <Relationship Id="rIdDgm" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramData" Target="../diagrams/data1.xml"/>
    </Relationships>`);

  zip.file("ppt/charts/chart1.xml", `<?xml version="1.0" encoding="UTF-8"?>
    <c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <c:chart><c:plotArea>
        <c:barChart><c:barDir val="bar"/><c:grouping val="clustered"/>
          <c:ser><c:idx val="0"/><c:order val="0"/>
            <c:tx><c:v>Share</c:v></c:tx>
            <c:cat><c:numRef><c:f>Sheet1!$A$2:$A$3</c:f><c:numCache><c:ptCount val="2"/></c:numCache></c:numRef></c:cat>
            <c:val><c:numRef><c:f>Sheet1!$B$2:$B$3</c:f><c:numCache><c:formatCode>0.0%</c:formatCode><c:ptCount val="2"/><c:pt idx="0"><c:v>0.28000000000000003</c:v></c:pt><c:pt idx="1"><c:v>0.155</c:v></c:pt></c:numCache></c:numRef></c:val>
          </c:ser>
        </c:barChart>
        <c:catAx><c:scaling><c:orientation val="maxMin"/></c:scaling></c:catAx>
      </c:plotArea></c:chart>
    </c:chartSpace>`);

  zip.file("ppt/charts/chart2.xml", `<?xml version="1.0" encoding="UTF-8"?>
    <c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart">
      <c:chart><c:plotArea>
        <c:scatterChart>
          <c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:v>New</c:v></c:tx>
            <c:xVal><c:numLit><c:formatCode>0%</c:formatCode><c:ptCount val="2"/><c:pt idx="0"><c:v>0.30</c:v></c:pt><c:pt idx="1"><c:v>0.41</c:v></c:pt></c:numLit></c:xVal>
            <c:yVal><c:numLit><c:ptCount val="2"/><c:pt idx="0"><c:v>2</c:v></c:pt><c:pt idx="1"><c:v>1</c:v></c:pt></c:numLit></c:yVal>
          </c:ser>
          <c:ser><c:idx val="1"/><c:order val="1"/><c:tx><c:v>Returning</c:v></c:tx>
            <c:xVal><c:numLit><c:formatCode>0%</c:formatCode><c:ptCount val="2"/><c:pt idx="0"><c:v>0.32</c:v></c:pt><c:pt idx="1"><c:v>0.40</c:v></c:pt></c:numLit></c:xVal>
            <c:yVal><c:numLit><c:ptCount val="2"/><c:pt idx="0"><c:v>2</c:v></c:pt><c:pt idx="1"><c:v>1</c:v></c:pt></c:numLit></c:yVal>
          </c:ser>
        </c:scatterChart>
      </c:plotArea></c:chart>
    </c:chartSpace>`);

  zip.file("ppt/diagrams/data1.xml", `<?xml version="1.0" encoding="UTF-8"?>
    <dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <dgm:ptLst>
        <dgm:pt modelId="doc" type="doc"/>
        <dgm:pt modelId="root" type="node"><dgm:t><a:p><a:r><a:t>All Patients</a:t></a:r></a:p></dgm:t></dgm:pt>
        <dgm:pt modelId="c1" type="node"><dgm:t><a:p><a:r><a:t>New Users</a:t></a:r></a:p></dgm:t></dgm:pt>
        <dgm:pt modelId="c2" type="node"><dgm:t><a:p><a:r><a:t>Returning Users</a:t></a:r></a:p></dgm:t></dgm:pt>
        <dgm:pt modelId="p1" type="pres"><dgm:t><a:p><a:r><a:t>Duplicate Layout Node</a:t></a:r></a:p></dgm:t></dgm:pt>
      </dgm:ptLst>
      <dgm:cxnLst>
        <dgm:cxn type="parOf" srcId="doc" destId="root" srcOrd="0"/>
        <dgm:cxn type="parOf" srcId="root" destId="c2" srcOrd="1"/>
        <dgm:cxn type="parOf" srcId="root" destId="c1" srcOrd="0"/>
      </dgm:cxnLst>
    </dgm:dataModel>`);

  // Slide 3: Empty spTree inheriting closing static text from slideLayout2
  zip.file("ppt/slides/slide3.xml", `<?xml version="1.0" encoding="UTF-8"?>
    <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
      <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
    </p:sld>`);
  zip.file("ppt/slides/_rels/slide3.xml.rels", `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rIdL" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout2.xml"/>
    </Relationships>`);

  zip.file("ppt/media/image1.png", masterLogo);
  zip.file("ppt/media/image2.png", contentPng);
  zip.file("ppt/media/image3.emf", Buffer.from("fake-emf-preview"));
  zip.file("ppt/embeddings/oleObject1.bin", Buffer.from("fake-ole"));

  return await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

test("extractPptx captures coordinates, groups, tables, charts, SmartArt, layout text, and media separation", async () => {
  const bytes = await buildSamplePptx();
  const deck = await extractPptx(bytes);

  assert.equal(deck.totalSlides, 3);
  assert.equal(deck.meta.aspectRatio, "16:9");
  assert.equal(deck.meta.title, "Quarterly Review");

  // Media separation: master logo vs slide content vs OLE preview
  const masterMedia = deck.media.filter(m => m.isMasterOrLayout);
  const slideMedia = deck.media.filter(m => m.role === "slide");
  const oleMedia = deck.media.filter(m => m.role === "ole-preview");
  assert.equal(masterMedia.length, 1, "master logo separated from slide images");
  assert.equal(slideMedia.length, 1, "slide content image kept in slide scope");
  assert.equal(oleMedia.length, 1, "hidden think-cell OLE preview separated as ole-preview");

  // Slide 1: inherited title box, transformed group box, merged table, no hidden think-cell OLE
  const s1 = deck.slides[0];
  assert.equal(s1.title, "Revenue Growth Summary");
  const titleEl = s1.elements.find(e => e.type === "text" && e.placeholder === "title");
  assert.deepEqual(titleEl.box, { x: 5, y: 5, w: 90, h: 10 }, "title inherits placeholder box from slideLayout1");
  const groupedEl = s1.elements.find(e => e.type === "text" && e.text === "Grouped KPI +28%");
  assert.ok(groupedEl, "grouped child shape extracted");
  assert.deepEqual(groupedEl.box, { x: 54, y: 24, w: 20, h: 10 }, "group affine transform applied accurately");
  const tableEl = s1.elements.find(e => e.type === "table");
  assert.equal(tableEl.rowCount, 3);
  assert.equal(tableEl.colCount, 2);
  assert.deepEqual(tableEl.rows[0], ["FY25 Metrics", null]);
  assert.deepEqual(tableEl.merges, [{ row: 0, col: 0, rowSpan: 1, colSpan: 2 }]);
  assert.equal(s1.elements.some(e => e.type === "ole"), false, "hidden think-cell OLE filtered out");
  assert.deepEqual(s1.notes, ["Highlight APAC momentum."]);

  // Slide 2: bar chart with missing categories warning + scatter chart with per-series X/Y + SmartArt tree
  const s2 = deck.slides[1];
  const bar = s2.elements.find(e => e.type === "chart" && e.chartType === "bar-horizontal");
  assert.equal(bar.categoryAxisReversed, true);
  assert.equal(bar.missingCategories, true);
  assert.equal(bar.series[0].values[0], 0.28, "IEEE-754 float noise cleaned");
  assert.deepEqual(bar.series[0].displayValues, ["28.0%", "15.5%"]);
  assert.ok(bar.warnings.some(w => /Category labels are empty/i.test(w)));

  const scatter = s2.elements.find(e => e.type === "chart" && e.chartType === "scatter");
  assert.equal(scatter.series.length, 2);
  assert.deepEqual(scatter.series[0].xDisplayValues, ["30%", "41%"]);
  assert.deepEqual(scatter.series[1].xDisplayValues, ["32%", "40%"]);
  assert.deepEqual(scatter.series[0].yValues, [2, 1]);

  const sa = s2.elements.find(e => e.type === "smartart");
  assert.deepEqual(sa.nodes, [{
    text: "All Patients",
    children: [{ text: "New Users" }, { text: "Returning Users" }],
  }], "SmartArt tree preserves srcOrd order and skips pres duplicates");

  // Slide 3: layout-only closing slide extracts static layout text
  const s3 = deck.slides[2];
  assert.equal(s3.title, "THANK YOU");
  assert.equal(s3.elements[0].fromLayout, true);

  // formatSlideForReader preserves Canvas Agent compatibility markers
  const formatted = formatSlideForReader(s2, deck);
  assert.match(formatted, /Slide 2/);
  assert.match(formatted, /28\.0%, 15\.5%/);
  assert.match(formatted, /All Patients[\s\S]*New Users/);
});

test("temp-cache resolves OS-authorized macOS, Windows, and Linux paths, verifies write auth, and falls back safely", () => {
  // macOS: ~/Library/Caches/PenEcho by default, or Electron app.getPath("cache")/PenEcho (sandbox-safe)
  assert.equal(
    resolveCacheDir({ platform: "darwin", home: "/Users/alice", env: {} }),
    "/Users/alice/Library/Caches/PenEcho",
  );
  assert.equal(
    resolveCacheDir({ platform: "darwin", home: "/Users/alice", macCacheBase: "/Users/alice/Library/Containers/app.penecho.desktop/Data/Library/Caches", env: {} }),
    "/Users/alice/Library/Containers/app.penecho.desktop/Data/Library/Caches/PenEcho",
  );

  // Windows: %LOCALAPPDATA%\PenEcho-Cache (separate from Squirrel's %LOCALAPPDATA%\penecho and Roaming %APPDATA%)
  const winCache = resolveCacheDir({ platform: "win32", home: "C:\\Users\\alice", env: { LOCALAPPDATA: "C:\\Users\\alice\\AppData\\Local" } });
  assert.equal(winCache, "C:\\Users\\alice\\AppData\\Local\\PenEcho-Cache");

  // Linux: $XDG_CACHE_HOME/penecho or ~/.cache/penecho
  assert.equal(
    resolveCacheDir({ platform: "linux", home: "/home/alice", env: { XDG_CACHE_HOME: "/var/cache/alice" } }),
    "/var/cache/alice/penecho",
  );

  // Test isolation: NODE_ENV=test + stateDir keeps tests out of host OS cache
  const isolated = resolveCacheDir({ stateDir: "/tmp/penecho-state", env: { NODE_ENV: "test" } });
  assert.equal(isolated, path.resolve("/tmp/penecho-state/cache"));

  // Explicit PENECHO_CACHE_DIR overrides platform defaults (used by Desktop main -> server)
  const fromEnv = resolveCacheDir({ stateDir: "/tmp/penecho-state", env: { NODE_ENV: "test", PENECHO_CACHE_DIR: "/tmp/custom-cache" } });
  assert.equal(fromEnv, path.resolve("/tmp/custom-cache"));

  // Write authorization probe + automatic fallback when primary path is blocked (e.g. a file occupies the path)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-cache-auth-"));
  try {
    const blockedPrimary = path.join(dir, "blocked-primary");
    fs.writeFileSync(blockedPrimary, "not-a-directory");
    const fallbackState = path.join(dir, "state");
    const chosen = ensureWritableCacheDir({ cacheDir: blockedPrimary, stateDir: fallbackState, env: {} });
    assert.equal(chosen, path.resolve(path.join(fallbackState, "cache")));
    assert.ok(fs.statSync(chosen).isDirectory());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("sweepCacheBucket reclaims expired TTL entries and enforces LRU byte cap while preserving pinned entries", () => {
  const bucket = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-cache-sweep-"));
  try {
    const now = Date.now();
    const makeEntry = (name, sizeBytes, ageMs) => {
      const dir = path.join(bucket, name);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "payload.bin"), Buffer.alloc(sizeBytes, 1));
      touchCacheEntry(dir, now - ageMs);
    };

    makeEntry("expired-deck", 1024, 25 * 60 * 60 * 1000); // > 24h old
    makeEntry("older-deck", 8 * 1024, 5 * 60 * 60 * 1000); // 5h old
    makeEntry("recent-deck", 8 * 1024, 2 * 60 * 60 * 1000); // 2h old
    makeEntry("pinned-expired", 4 * 1024, 48 * 60 * 60 * 1000); // > 24h old but actively pinned

    const res = sweepCacheBucket(bucket, {
      maxAgeMs: 24 * 60 * 60 * 1000,
      maxBytes: 14 * 1024, // holds pinned-expired (4 KB) + recent-deck (8 KB) = 12 KB, forcing older-deck out
      freshGraceMs: 60 * 1000,
      keepNames: new Set(["pinned-expired"]),
      now,
    });

    assert.equal(fs.existsSync(path.join(bucket, "expired-deck")), false, "TTL-expired entry removed");
    assert.equal(fs.existsSync(path.join(bucket, "older-deck")), false, "oldest LRU entry evicted over byte cap");
    assert.equal(fs.existsSync(path.join(bucket, "recent-deck")), true, "most recently used entry kept");
    assert.equal(fs.existsSync(path.join(bucket, "pinned-expired")), true, "pinned active entry preserved");
    assert.deepEqual(res.removed.sort(), ["expired-deck", "older-deck"]);
  } finally {
    fs.rmSync(bucket, { recursive: true, force: true });
  }
});

test("unpackPptxToDir writes to OS cache outside docs folder, avoids same-name collisions, optimizes images, and caches hits", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-pptx-unpack-"));
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-pptx-cache-"));
  try {
    // Create an oversized 1400x800 photo-like PNG (>200 KB) to verify sharp compression under 70 KB.
    const raw = Buffer.alloc(1400 * 800 * 3);
    const seed = crypto.randomBytes(1400 * 3);
    for (let y = 0; y < 800; y++) {
      for (let x = 0; x < 1400; x++) {
        const idx = (y * 1400 + x) * 3;
        const block = ((x >> 3) * 19 + (y >> 3) * 31) & 255;
        raw[idx] = (block + (seed[x * 3] & 31)) & 255;
        raw[idx + 1] = ((block * 3) + (seed[x * 3 + 1] & 31)) & 255;
        raw[idx + 2] = ((block * 7) + (seed[x * 3 + 2] & 31)) & 255;
      }
    }
    const bigPng = await sharp(raw, { raw: { width: 1400, height: 800, channels: 3 } }).png({ compressionLevel: 1 }).toBuffer();
    assert.ok(bigPng.length > 100 * 1024, `fixture image starts oversized (${bigPng.length} bytes)`);

    const lineA = path.join(dir, "line-a");
    const lineB = path.join(dir, "line-b");
    fs.mkdirSync(lineA, { recursive: true });
    fs.mkdirSync(lineB, { recursive: true });
    const pptxPath = path.join(lineA, "sample.pptx");
    const otherSameName = path.join(lineB, "sample.pptx");
    fs.writeFileSync(pptxPath, await buildSamplePptx({ bigPng }));
    assert.notEqual(unpackedKeyFor(pptxPath), unpackedKeyFor(otherSameName), "same filename in different folders gets distinct cache keys");

    const first = await unpackPptxToDir(pptxPath, "", { cacheOptions: { cacheDir } });
    assert.equal(first.cached, false);
    assert.ok(first.outDir.startsWith(path.resolve(cacheDir)), "unpacked files live in cacheDir, not docs folder");
    assert.equal(fs.existsSync(path.join(lineA, ".pptx")), false, "docs folder stays completely clean");
    assert.ok(fs.existsSync(first.deckJsonPath));
    assert.ok(fs.existsSync(first.summaryPath));
    assert.ok(fs.existsSync(first.slidesMdPath), "emits compact all-slides slides.md");
    assert.ok(fs.existsSync(path.join(first.slidesDir, "slide-01.json")));
    assert.ok(fs.existsSync(path.join(first.slidesDir, "slide-03.json")));
    const summaryText = fs.readFileSync(first.summaryPath, "utf8");
    assert.match(summaryText, /penecho-cache:\/\/pptx\//);
    assert.match(summaryText, /slides\.md/, "summary.md directs agents to slides.md first");
    assert.match(summaryText, /elements\[\]/, "summary.md documents slide JSON elements[] schema");
    assert.match(summaryText, /table\.rows\[r\]\[c\]/, "summary.md documents null merged table cells");

    const slidesMdText = fs.readFileSync(first.slidesMdPath, "utf8");
    assert.match(slidesMdText, /## Slide 1:/);
    assert.match(slidesMdText, /## Slide 2:/);
    assert.match(slidesMdText, /\| --- \|/, "renders GFM Markdown tables");
    assert.match(slidesMdText, /↳/, "marks merged table cells with ↳ instead of null");
    assert.match(slidesMdText, /Chart \(/, "includes chart series and categories");
    assert.match(slidesMdText, /SmartArt:/, "includes SmartArt hierarchy");
    assert.match(slidesMdText, /Speaker notes:/, "includes speaker notes");
    assert.match(slidesMdText, /assets\/img-/, "lists content image paths");
    assert.doesNotMatch(slidesMdText, /data:image\//, "slides.md never contains base64 images");

    const rawDeckJson = fs.readFileSync(first.deckJsonPath, "utf8");
    assert.doesNotMatch(rawDeckJson, /data:image\//, "deck.json never contains base64 images");

    const slideImg = first.deck.media.find(m => m.role === "slide");
    assert.ok(slideImg.file.startsWith("assets/"));
    assert.ok(slideImg.optimizedBytes <= 70 * 1024, `large image compressed to ${slideImg.optimizedBytes} bytes`);
    assert.ok(slideImg.estimatedBase64Chars < 100_000, "fits safely within 200k Canvas slide budget");

    const masterImg = first.deck.media.find(m => m.isMasterOrLayout);
    assert.ok(masterImg.file.startsWith("assets/master/"), "master logo placed in assets/master/");

    const second = await unpackPptxToDir(pptxPath, "", { cacheOptions: { cacheDir } });
    assert.equal(second.cached, true, "second unpack reuses cache");
    assert.equal(second.slidesMdPath, first.slidesMdPath, "cache hit also returns slidesMdPath");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test("slides.expandSlide and canvas-file inline local and cached PPTX images while blocking traversal", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-slide-img-"));
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-slide-cache-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-slide-outside-"));
  try {
    const localImgDir = path.join(dir, "imgs");
    const cachedAssetsDir = path.join(cacheDir, "unpacked", "pptx", "deck-1234", "assets");
    fs.mkdirSync(localImgDir, { recursive: true });
    fs.mkdirSync(cachedAssetsDir, { recursive: true });
    const png = await sharp({
      create: { width: 20, height: 20, channels: 4, background: { r: 0, g: 163, b: 224, alpha: 1 } },
    }).png().toBuffer();
    fs.writeFileSync(path.join(localImgDir, "local.png"), png);
    fs.writeFileSync(path.join(cachedAssetsDir, "img-02.png"), png);
    fs.writeFileSync(path.join(outside, "secret.png"), png);

    const relEscape = path.relative(dir, path.join(outside, "secret.png")).split(path.sep).join("/");
    const absOutside = path.join(outside, "secret.png");
    const absCached = path.join(cachedAssetsDir, "img-02.png");
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Demo</title></head><body>
      <div class="slide" data-penecho-slide data-penecho-template="healthcare" data-penecho-deck="Demo">
        <div class="hd"><h1>Local &amp; cached images</h1></div>
        <div class="body">
          <img class="local-ok" src="imgs/local.png" alt="local">
          <img class="cache-scheme-ok" src="penecho-cache://pptx/deck-1234/assets/img-02.png" alt="cached">
          <img class="cache-abs-ok" src="${absCached}" alt="cached-abs">
          <img class="blocked-rel" src="${relEscape}" alt="blocked-rel">
          <img class="blocked-scheme" src="penecho-cache://pptx/../../secret.png" alt="blocked-scheme">
          <img class="blocked-abs" src="${absOutside}" alt="blocked-abs">
        </div>
      </div></body></html>`;

    const pptxCacheDir = path.join(cacheDir, "unpacked", "pptx");
    const expanded = slides.expandSlide(html, { baseDir: dir, pptxCacheDir });
    assert.match(expanded, /class="local-ok" src="data:image\/png;base64,[A-Za-z0-9+/=]+"/, "in-folder relative image inlined");
    assert.match(expanded, /class="cache-scheme-ok" src="data:image\/png;base64,[A-Za-z0-9+/=]+"/, "penecho-cache:// image inlined");
    assert.match(expanded, /class="cache-abs-ok" src="data:image\/png;base64,[A-Za-z0-9+/=]+"/, "confined absolute cache image inlined");
    assert.ok(expanded.includes(`src="${relEscape}"`), "relative path traversal outside baseDir is never inlined");
    assert.ok(expanded.includes(`src="penecho-cache://pptx/../../secret.png"`), "cache scheme traversal is never inlined");
    assert.ok(expanded.includes(`src="${absOutside}"`), "absolute path outside cacheDir is never inlined");

    assert.doesNotThrow(() => checkPicture("files/line/demo.slide-01.html", html, { baseDir: dir, pptxCacheDir }));
    const made = await makePicture({ source: "files/line/demo.slide-01.html", text: html, existing: null, name: "demo", baseDir: dir, pptxCacheDir, renderPage: () => null });
    const widget = JSON.parse(Buffer.from(made.bundle.assets.find(a => a.kind === "widget").dataBase64, "base64").toString());
    assert.match(widget.html, /class="cache-scheme-ok" src="data:image\/png;base64,/, "saved Canvas widget carries inlined cached image");
    assert.ok(slideUnchanged(JSON.stringify(made.bundle), "files/line/demo.slide-01.html", html, { baseDir: dir, pptxCacheDir }), "slideUnchanged matches with pptxCacheDir");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(cacheDir, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("Service.preparePptxAttachments auto-unpacks into cache dir (leaving docs folder clean) and sweeps stale entries", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-service-pptx-"));
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-service-cache-"));
  try {
    const lineFiles = path.join(dir, "files", "demo-line");
    fs.mkdirSync(lineFiles, { recursive: true });
    const pptxPath = path.join(lineFiles, "client-deck.pptx");
    fs.writeFileSync(pptxPath, await buildSamplePptx());

    // Seed an expired entry in the cache bucket to verify preparePptxAttachments reclaims it automatically.
    const staleEntry = path.join(cacheDir, "unpacked", "pptx", "stale-old-deck");
    fs.mkdirSync(staleEntry, { recursive: true });
    fs.writeFileSync(path.join(staleEntry, "deck.json"), "{}");
    touchCacheEntry(staleEntry, Date.now() - 48 * 60 * 60 * 1000);

    const fakeService = Object.create(Service.prototype);
    fakeService.cloudOnly = false;
    fakeService.directory = path.join(dir, "state");
    fakeService.cacheDirOption = cacheDir;
    fakeService.verifiedCacheDir = "";
    fakeService.home = "";

    const note = await fakeService.preparePptxAttachments({ docsPath: dir }, [pptxPath, path.join(lineFiles, "readme.txt")]);
    assert.match(note, /Pre-extracted PowerPoint content/);
    assert.match(note, /client-deck\.pptx \(3 slides\)/);
    assert.match(note, /slides\.md/, "prompt points agents to slides.md first");
    assert.match(note, /summary\.md/);
    assert.match(note, /deck\.json/);
    assert.match(note, /penecho-cache:\/\/pptx\//);
    assert.match(note, /PenEcho inlines them automatically/);
    assert.equal(fs.existsSync(path.join(lineFiles, ".pptx")), false, "no .pptx sidecar left inside docs folder");
    assert.ok(fs.existsSync(path.join(unpackedDirFor(pptxPath, { cacheDir }), "slides.md")));
    assert.ok(fs.existsSync(path.join(unpackedDirFor(pptxPath, { cacheDir }), "deck.json")));
    assert.equal(fs.existsSync(staleEntry), false, "expired cache entry automatically swept");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});
