"use strict";
// A saved Canvas in its first form and its second, and turning one into the other.
const { CANVAS_SIZE, CANVAS_SNAPSHOT_ID_PATTERN } = require("./command/limits.js");
const { normalizeCanvasTheme } = require("./command/prompts.js");

function validSnapshotDataUrl(value, allowedTypes, maximumBytes) {
  if(typeof value!=="string")return false;
  const match=/^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if(!match||!allowedTypes.has(match[1].toLowerCase())||match[2].length>Math.ceil(maximumBytes/3)*4+4)return false;
  try{return Buffer.from(match[2],"base64").length<=maximumBytes}catch{return false}
}
function canonicalSharedCanvasV1(value) {
  const version=value?.version??value?.bundleVersion??1;
  if(!value||typeof value!=="object"||Array.isArray(value)||version!==1||typeof value.id!=="string"||!CANVAS_SNAPSHOT_ID_PATTERN.test(value.id))return null;
  const createdAt=Number(value.createdAt),name=typeof value.name==="string"?value.name.trim().slice(0,48):"",
    updatedAt=Number(value.updatedAt||createdAt),
    theme=normalizeCanvasTheme(value.theme),
    view=value.view&&[value.view.scale,value.view.panX,value.view.panY].every(Number.isFinite)
      ?{scale:Math.max(.03,Math.min(2,value.view.scale)),panX:value.view.panX,panY:value.view.panY,navigationLocked:value.view.navigationLocked===true,...(value.view.region&&[value.view.region.x,value.view.region.y,value.view.region.w,value.view.region.h].every(Number.isFinite)&&value.view.region.w>0&&value.view.region.h>0?{region:{x:value.view.region.x,y:value.view.region.y,w:value.view.region.w,h:value.view.region.h}}:{})}:null,
    animations=Array.isArray(value.animations)&&value.animations.length<=100?value.animations:null,
    widgets=Array.isArray(value.widgets)&&value.widgets.length<=100?value.widgets:null,
    textBoxes=value.textBoxes===undefined?[]:Array.isArray(value.textBoxes)&&value.textBoxes.length<=50?value.textBoxes:null,
    images=value.images===undefined?[]:Array.isArray(value.images)&&value.images.length<=100?value.images:null,
    tiles=Array.isArray(value.tiles)&&value.tiles.length<=1600?value.tiles:null;
  if(!Number.isSafeInteger(createdAt)||createdAt<1||createdAt>Date.now()+86400000||!Number.isSafeInteger(updatedAt)||updatedAt<createdAt||updatedAt>Date.now()+86400000||!view||!animations||!widgets||!textBoxes||!images||!tiles)return null;
  if(!validSnapshotDataUrl(value.preview,new Set(["image/png","image/webp"]),2*1024*1024))return null;
  const seenTiles=new Set();
  for(const tile of tiles) {
    if(!tile||typeof tile!=="object"||typeof tile.k!=="string"||!/^\d{1,2},\d{1,2}$/.test(tile.k)||seenTiles.has(tile.k)||!validSnapshotDataUrl(tile.data,new Set(["image/png"]),4*1024*1024))return null;
    const [x,y]=tile.k.split(",").map(Number);
    if(x<0||y<0||x>=Math.ceil(CANVAS_SIZE/512)||y>=Math.ceil(CANVAS_SIZE/512))return null;
    seenTiles.add(tile.k);
  }
  for(const image of images) {
    if(!image||typeof image!=="object"||typeof image.id!=="string"||!/^image-\d+$/.test(image.id)||!validSnapshotDataUrl(image.data,new Set(["image/png","image/jpeg","image/webp","image/gif"]),32*1024*1024))return null;
    if(![image.x,image.y,image.w,image.h,image.naturalW,image.naturalH].every(Number.isFinite)||image.x<0||image.y<0||image.w<1||image.h<1||image.x+image.w>CANVAS_SIZE||image.y+image.h>CANVAS_SIZE||image.naturalW<1||image.naturalH<1||image.naturalW>2048||image.naturalH>2048||image.naturalW*image.naturalH>16*1024*1024)return null;
    if(image.plotExpression!==undefined&&(typeof image.plotExpression!=="string"||!image.plotExpression.trim()||image.plotExpression.trim().length>180))return null;
  }
  const canonicalTextBoxes=[];
  for(const item of textBoxes) {
    if(!item||typeof item!=="object"||typeof item.id!=="string"||!/^text-box-\d+$/.test(item.id)||typeof item.text!=="string"||!item.text.trim()||item.text.length>2000)return null;
    if(![item.x,item.y,item.w,item.h,item.maxWidth,item.fontSize].every(Number.isFinite)||item.x<0||item.y<0||item.w<=0||item.h<=0||item.x+item.w>CANVAS_SIZE||item.y+item.h>CANVAS_SIZE||item.maxWidth<item.fontSize*3||item.maxWidth>CANVAS_SIZE||item.fontSize<1||item.fontSize>2000)return null;
    canonicalTextBoxes.push({
      id:item.id,x:item.x,y:item.y,w:item.w,h:item.h,maxWidth:item.maxWidth,fontSize:item.fontSize,
      color:typeof item.color==="string"?item.color.slice(0,40):"#1f2937",text:item.text,
    });
  }
  const serializedWidgets=JSON.stringify(widgets),serializedAnimations=JSON.stringify(animations),serializedTextBoxes=JSON.stringify(canonicalTextBoxes);
  if(Buffer.byteLength(serializedWidgets,"utf8")>5*1024*1024||Buffer.byteLength(serializedAnimations,"utf8")>2*1024*1024||Buffer.byteLength(serializedTextBoxes,"utf8")>256*1024)return null;
  return {
    version:1,id:value.id,createdAt,updatedAt,name,theme,view,
    animations,widgets,textBoxes:canonicalTextBoxes,
    images:images.map(image=>({
      id:image.id,x:Math.min(Math.round(image.x),CANVAS_SIZE-Math.round(image.w)),
      y:Math.min(Math.round(image.y),CANVAS_SIZE-Math.round(image.h)),w:Math.round(image.w),h:Math.round(image.h),
      naturalW:Math.round(image.naturalW),naturalH:Math.round(image.naturalH),
      sourceName:typeof image.sourceName==="string"?image.sourceName.trim().slice(0,160):"",
      ...(typeof image.plotExpression==="string"?{plotExpression:image.plotExpression.trim()}:{}),
      data:image.data,
    })),
    tiles:tiles.map(tile=>({k:tile.k,data:tile.data})),
    preview:value.preview,
  };
}
function plainObject(value) {
  return value&&typeof value==="object"&&!Array.isArray(value)?value:null;
}
function bundleDataUrl(asset, allowedTypes, maximumBytes) {
  if(!plainObject(asset)||typeof asset.contentType!=="string"||typeof asset.dataBase64!=="string")return null;
  const contentType=asset.contentType.toLowerCase(),url=`data:${contentType};base64,${asset.dataBase64}`;
  return validSnapshotDataUrl(url,allowedTypes,maximumBytes)?url:null;
}
function dataUrlParts(value) {
  const match=/^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value||"");
  return match?{contentType:match[1].toLowerCase(),dataBase64:match[2]}:null;
}
function canvasBundleAssetKey(asset,index) {
  const metadata=plainObject(asset?.metadata)||{};
  if(asset?.kind==="preview")return "preview";
  if(asset?.kind==="tile"&&typeof metadata.tileKey==="string")return `tile:${metadata.tileKey}`;
  if(asset?.kind==="widget"&&typeof metadata.widgetId==="string")return `widget:${metadata.widgetId}`;
  if(typeof metadata.resourceId==="string")return `resource:${metadata.resourceId}`;
  if(typeof metadata.id==="string")return `${asset?.kind||"asset"}:${metadata.id}`;
  return `${asset?.kind||"asset"}:${index}`;
}
function canvasBundleToV1(value, identity = value) {
  if(!plainObject(value)||(value.version!==undefined&&value.version!==2)||value.bundleVersion!==2||value.mode!=="snapshot"||value.formatVersion!==1||!plainObject(value.manifest)||!Array.isArray(value.assets)||value.assets.length>4096)return null;
  const manifest=value.manifest,seen=new Set(),tiles=[],widgets=[],images=[];
  if(manifest.format!=="penecho-raster-tiles"||manifest.formatVersion!==1||manifest.tileSize!==512||manifest.canvasSize?.width!==CANVAS_SIZE||manifest.canvasSize?.height!==CANVAS_SIZE)return null;
  let preview=null;
  for(let index=0;index<value.assets.length;index++) {
    const asset=value.assets[index],metadata=plainObject(asset?.metadata)||{},key=canvasBundleAssetKey(asset,index);
    if(!plainObject(asset)||seen.has(key)||typeof asset.kind!=="string"||!plainObject(asset.metadata))return null;
    seen.add(key);
    if(asset.kind==="preview") {
      if(preview)return null;
      preview=bundleDataUrl(asset,new Set(["image/png","image/webp"]),2*1024*1024);
      if(!preview)return null;
    } else if(asset.kind==="tile") {
      const data=bundleDataUrl(asset,new Set(["image/png"]),4*1024*1024);
      if(!data||typeof metadata.tileKey!=="string")return null;
      tiles.push({k:metadata.tileKey,data});
    } else if(asset.kind==="widget") {
      const data=bundleDataUrl(asset,new Set(["application/json"]),1024*1024);
      if(!data||typeof metadata.widgetId!=="string")return null;
      let widget;
      try{widget=JSON.parse(Buffer.from(dataUrlParts(data).dataBase64,"base64").toString("utf8"))}catch{return null}
      if(!plainObject(widget)||widget.id!==metadata.widgetId)return null;
      widgets.push(widget);
    } else if(asset.kind==="resource"&&metadata.resourceType==="image") {
      const data=bundleDataUrl(asset,new Set(["image/png","image/jpeg","image/webp","image/gif"]),32*1024*1024);
      if(!data||typeof metadata.resourceId!=="string")return null;
      images.push({...metadata,id:metadata.resourceId,data});
    } else {
      const data=bundleDataUrl(asset,new Set([String(asset.contentType||"").toLowerCase()]),32*1024*1024);
      if(!data)return null;
    }
  }
  if(!preview)return null;
  const metadata=plainObject(identity)||{},id=metadata.id??value.id??manifest.id,
    createdAt=metadata.createdAt??value.createdAt??manifest.createdAt,
    updatedAt=metadata.updatedAt??value.updatedAt??manifest.updatedAt??createdAt,
    name=metadata.name??value.name??manifest.name??"";
  return {
    version:1,
    id,createdAt,updatedAt,name,
    theme:manifest.theme,
    view:manifest.view,
    animations:manifest.animations||[],
    widgets,
    textBoxes:manifest.textBoxes||[],
    images,
    tiles,
    preview,
  };
}
function v1ToCanvasBundle(snapshot, source={}) {
  const coreKinds=new Set(["preview","tile","widget"]),
    extensionAssets=Array.isArray(source.assets)?source.assets.filter(asset=>!coreKinds.has(asset?.kind)&&!(asset?.kind==="resource"&&asset?.metadata?.resourceType==="image")):[],
    preview=dataUrlParts(snapshot.preview);
  return {
    version:2,
    bundleVersion:2,
    mode:"snapshot",
    formatVersion:1,
    extensions:plainObject(source.extensions)||{},
    manifest:{
      format:"penecho-raster-tiles",
      formatVersion:1,
      canvasSize:{width:CANVAS_SIZE,height:CANVAS_SIZE},
      tileSize:512,
      theme:snapshot.theme,
      view:snapshot.view,
      animations:snapshot.animations,
      textBoxes:snapshot.textBoxes,
      savedAt:new Date(snapshot.updatedAt||snapshot.createdAt).toISOString(),
      extensions:plainObject(source.manifest?.extensions)||{},
    },
    assets:[
      ...snapshot.tiles.map(tile=>{const data=dataUrlParts(tile.data);return {kind:"tile",contentType:data.contentType,metadata:{tileKey:tile.k},dataBase64:data.dataBase64}}),
      ...snapshot.widgets.map(widget=>({kind:"widget",contentType:"application/json",metadata:{widgetId:widget.id,...(widget.pluginId?{pluginId:widget.pluginId}:{})},dataBase64:Buffer.from(JSON.stringify(widget),"utf8").toString("base64")})),
      ...snapshot.images.map(image=>{const data=dataUrlParts(image.data),{data:ignored,...metadata}=image;return {kind:"resource",contentType:data.contentType,metadata:{resourceId:image.id,resourceType:"image",...metadata},dataBase64:data.dataBase64}}),
      ...extensionAssets,
      {kind:"preview",contentType:preview.contentType,metadata:{width:640,height:426},dataBase64:preview.dataBase64},
    ],
  };
}

module.exports = { validSnapshotDataUrl, canonicalSharedCanvasV1, plainObject, canvasBundleToV1, v1ToCanvasBundle };
