// The shapes of what the agent may put on a Canvas.
import { VISUAL_EXPLORER_FRAMEWORK_VERSION, VISUAL_EXPLORER_SOURCE_FORMAT } from './limits.mjs'

export const REGION_SCHEMA = Object.freeze({
  type:'object',
  additionalProperties:false,
  properties:{ x:{ type:'number', required:true }, y:{ type:'number', required:true }, width:{ type:'number', required:true }, height:{ type:'number', required:true } },
})
export const PLACEMENT_SCHEMA = Object.freeze({
  type:'object',
  additionalProperties:false,
  properties:{
    mode:{ type:'string', enum:['auto', 'absolute', 'relative'] },
    x:{ type:'number' },
    y:{ type:'number' },
    anchorObjectId:{ type:'string' },
    relation:{ type:'string', enum:['right', 'left', 'above', 'below'] },
    align:{ type:'string', enum:['start', 'center', 'end'] },
    gap:{ type:'number' },
  },
})
export const PLANNED_WIDGET_SCHEMA = Object.freeze({
  type:'object',
  additionalProperties:false,
  properties:{
    width:{ type:'number', required:true },
    height:{ type:'number', required:true },
    bodyPx:{ type:'number' },
    captionPx:{ type:'number' },
    titlePx:{ type:'number' },
    sourceFormat:{ type:'string', enum:[VISUAL_EXPLORER_SOURCE_FORMAT] },
    placement:PLACEMENT_SCHEMA,
  },
})
// Note cards: host-rendered portrait knowledge cards / work notes. The note
// source is validated by packages/shared/note-card.js on the Canvas.
const NOTE_BLOCK_SCHEMA = Object.freeze({
  type:'object',
  additionalProperties:false,
  properties:{
    type:{ type:'string', enum:['markdown','formula','keypoints','callout','qa','checklist','graph','code','quote','table','image','ink','divider'], required:true },
    text:{ type:'string' }, latex:{ type:'string' }, caption:{ type:'string' }, title:{ type:'string' },
    items:{ type:'array' }, question:{ type:'string' }, answer:{ type:'string' },
    tone:{ type:'string', enum:['key','definition','tip','warning','example','question'] },
    expression:{ type:'string' }, expressions:{ type:'array', items:{ type:'string' } }, parameters:{ type:'object', additionalProperties:true },
    language:{ type:'string' }, source:{ type:'string' }, rows:{ type:'array', items:{ type:'array' } }, header:{ type:'boolean' },
    src:{ type:'string' }, alt:{ type:'string' }, ref:{ type:'string' },
  },
})
const NOTE_SCHEMA = Object.freeze({
  type:'object',
  additionalProperties:false,
  description:'Note card source. title is required and searchable; style "card" for study knowledge, "note" for work notes; category is one id: concept|formula|example|reference|idea|work|meeting|todo or a user category; 1–24 blocks in reading order. Markdown supports $inline$ and $$display$$ LaTeX. qa blocks are flashcards. PenEcho renders the fixed portrait card; never send HTML.',
  properties:{
    title:{ type:'string', required:true }, subtitle:{ type:'string' }, style:{ type:'string', enum:['card','note'] }, category:{ type:'string' },
    tags:{ type:'array', items:{ type:'string' } }, summary:{ type:'string' }, bookmarked:{ type:'boolean' },
    blocks:{ type:'array', items:NOTE_BLOCK_SCHEMA, required:true },
  },
})
const DRAWING_SCHEMA = Object.freeze({
  type:'object',
  additionalProperties:false,
  properties:{
    origin:{ type:'array', items:{ type:'integer' }, required:true },
    types:{ type:'array', items:{ type:'string', enum:['line', 'smooth', 'rect', 'ellipse', 'circle', 'arc'] }, required:true },
    items:{ type:'array', items:{ type:'array' }, required:true },
    closed:{ type:'array', items:{ type:'integer' } },
    fill:{ type:'array', items:{ type:'integer' } },
    arrows:{ type:'array', items:{ type:'integer' } },
    width:{ type:'integer' },
    tension:{ type:'integer' },
  },
})
function canvasAgentDrawingError(code, message, details = null) {
  const error=new Error(message)
  error.code=code
  error.details=details
  return error
}
function canvasAgentDrawingCoordinateIndexes(type, item) {
  if (type==='line' || type==='smooth') return item.map((_,index)=>index)
  if (['rect','ellipse','circle','arc'].includes(type)) return item.length>=2?[0,1]:[]
  return []
}
function canonicalizeCanvasAgentDrawingInteger(value) {
  if (Number.isInteger(value)) return value
  if (typeof value!=='string' || !/^(?:0|-?[1-9]\d*)$/.test(value)) return value
  const integer=Number(value)
  return Number.isSafeInteger(integer)?integer:value
}
export function canonicalizeCanvasAgentDrawing(value) {
  const drawing=value&&typeof value==='object'&&!Array.isArray(value)?value:null,
    origin=Array.isArray(drawing?.origin)?drawing.origin:null,
    types=Array.isArray(drawing?.types)?drawing.types:null,
    submittedItems=Array.isArray(drawing?.items)?drawing.items:null
  if (!origin || origin.length!==2 || !origin.every(Number.isInteger)) {
    throw canvasAgentDrawingError('CANVAS_DRAWING_ORIGIN_INVALID','Drawing origin must contain exactly two integer coordinates.',{path:'drawing.origin'})
  }
  for (let index=0;index<origin.length;index++) {
    if (origin[index]<0) throw canvasAgentDrawingError(
      'CANVAS_DRAWING_NEGATIVE_COORDINATE',
      `Drawing origin coordinate ${index} must be non-negative; received ${origin[index]}. Placement does not repair invalid drawing coordinates.`,
      {path:`drawing.origin[${index}]`,value:origin[index],minimum:0},
    )
  }
  if (!types || !submittedItems || !types.length || types.length!==submittedItems.length) {
    throw canvasAgentDrawingError(
      'CANVAS_DRAWING_TYPES_ITEMS_MISMATCH',
      'Drawing types and items must be non-empty parallel arrays with equal lengths.',
      {typesLength:types?.length??null,itemsLength:submittedItems?.length??null},
    )
  }
  let changed=false
  const items=submittedItems.map((submittedItem,itemIndex)=>{
    const type=String(types[itemIndex]||'')
    let item=submittedItem
    if (Array.isArray(submittedItem) && submittedItem.length && submittedItem.every(Array.isArray)) {
      if (!['line','smooth'].includes(type)) {
        throw canvasAgentDrawingError(
          'CANVAS_DRAWING_POINT_PAIRS_UNSUPPORTED',
          `Drawing item ${itemIndex} may use coordinate-pair arrays only for line or smooth primitives.`,
          {path:`drawing.items[${itemIndex}]`,type},
        )
      }
      const pairs=submittedItem.map(pair=>pair.map(canonicalizeCanvasAgentDrawingInteger))
      if (pairs.length<2 || pairs.some(pair=>pair.length!==2 || !pair.every(Number.isInteger))) {
        throw canvasAgentDrawingError(
          'CANVAS_DRAWING_POINT_PAIRS_INVALID',
          `Drawing item ${itemIndex} coordinate-pair input must contain at least two entries, each with exactly two integers.`,
          {path:`drawing.items[${itemIndex}]`,type},
        )
      }
      item=pairs.flat()
      changed=true
    } else if (Array.isArray(submittedItem)) {
      item=submittedItem.map(canonicalizeCanvasAgentDrawingInteger)
      if (submittedItem.some((entry,index)=>entry!==item[index])) changed=true
    }
    if (!Array.isArray(item) || !item.every(Number.isInteger)) {
      throw canvasAgentDrawingError(
        'CANVAS_DRAWING_ITEM_INVALID',
        `Drawing item ${itemIndex} must be an integer parameter array.`,
        {path:`drawing.items[${itemIndex}]`,type},
      )
    }
    if (['line','smooth'].includes(type) && (item.length<4 || item.length%2!==0)) {
      throw canvasAgentDrawingError(
        'CANVAS_DRAWING_ITEM_INVALID',
        `Drawing item ${itemIndex} must contain at least two complete coordinate pairs.`,
        {path:`drawing.items[${itemIndex}]`,type,valueCount:item.length},
      )
    }
    for (const coordinateIndex of canvasAgentDrawingCoordinateIndexes(type,item)) {
      if (item[coordinateIndex]<0) throw canvasAgentDrawingError(
        'CANVAS_DRAWING_NEGATIVE_COORDINATE',
        `Drawing item ${itemIndex} coordinate ${coordinateIndex} must be non-negative; received ${item[coordinateIndex]}. Placement does not repair invalid drawing coordinates.`,
        {path:`drawing.items[${itemIndex}][${coordinateIndex}]`,type,value:item[coordinateIndex],minimum:0},
      )
    }
    return item
  })
  return changed?{...drawing,items}:drawing
}
export function createItemSchema(session) {
  const privatePluginIds=session.widgetCapabilities.privatePlugins.map(plugin=>plugin.id).filter(id=>id!=='general')
  const htmlProperties={
    type:{ type:'string', const:'widget', required:true }, pluginId:{ type:'string', const:'general', required:true }, widgetType:{ type:'string', const:'html_widget', required:true }, title:{ type:'string', required:true },
    html:{ type:'string', required:true }, copyText:{ type:'string' }, copyLabel:{ type:'string' }, refreshSeconds:{ type:'integer' }, width:{ type:'number' }, height:{ type:'number' }, placement:PLACEMENT_SCHEMA,
  }
  const oneOf=[
    {
      type:'object', additionalProperties:false,
      properties:{ type:{ type:'string', const:'text', required:true }, text:{ type:'string', required:true }, fontSize:{ type:'number' }, maxWidth:{ type:'number' }, color:{ type:'string' }, placement:PLACEMENT_SCHEMA },
    },
    {
      type:'object', additionalProperties:false,
      properties:{ type:{ type:'string', const:'formula', required:true }, latex:{ type:'string', required:true }, fontSize:{ type:'number' }, color:{ type:'string' }, placement:PLACEMENT_SCHEMA },
    },
    {
      type:'object', additionalProperties:false,
      properties:{ type:{ type:'string', const:'plot', required:true }, expression:{ type:'string', required:true }, width:{ type:'number' }, height:{ type:'number' }, color:{ type:'string' }, title:{ type:'string' }, placement:PLACEMENT_SCHEMA },
    },
    {
      type:'object', additionalProperties:false,
      properties:{ type:{ type:'string', const:'drawing', required:true }, drawing:{ ...DRAWING_SCHEMA, required:true }, color:{ type:'string' }, placement:PLACEMENT_SCHEMA },
    },
    {
      type:'object', additionalProperties:false,
      properties:htmlProperties,
    },
    {
      type:'object', additionalProperties:false,
      properties:{
        type:htmlProperties.type, pluginId:htmlProperties.pluginId, widgetType:htmlProperties.widgetType, title:htmlProperties.title, html:htmlProperties.html,
        sourceFormat:{ type:'string', const:VISUAL_EXPLORER_SOURCE_FORMAT, required:true }, frameworkVersion:{ type:'string', const:VISUAL_EXPLORER_FRAMEWORK_VERSION, required:true },
        refreshSeconds:{ type:'integer', const:0, required:true },
        width:{ type:'number', required:true, description:'Finite positive width, greater than zero; reuse the inspected proposal on a nonempty Canvas.' },
        height:{ type:'number', required:true, description:'Finite positive height, greater than zero; reuse the inspected proposal on a nonempty Canvas.' },
        placement:{ ...PLACEMENT_SCHEMA, required:true, properties:{ ...PLACEMENT_SCHEMA.properties, mode:{ type:'string', enum:['auto','absolute'], required:true, description:'auto on the authoritative empty Canvas; otherwise reuse the inspected absolute placement.' } } },
        deliveryMode:{ type:'string', enum:['progressive'], description:'One Visual Explorer only. Use items[0].deliveryMode, never canvas_create.deliveryMode.' },
      },
    },
  ]
  if(privatePluginIds.length)oneOf.push({
    type:'object', additionalProperties:false,
    properties:{ ...htmlProperties, pluginId:{ type:'string', enum:privatePluginIds, required:true }, sourceFormat:{ type:'string' }, frameworkVersion:{ type:'string' } },
  })
  oneOf.push({
      type:'object', additionalProperties:false,
      properties:{ type:{ type:'string', const:'image', required:true }, attachmentId:{ type:'string', required:true }, width:{ type:'number' }, height:{ type:'number' }, placement:PLACEMENT_SCHEMA },
    })
  oneOf.push({
      type:'object', additionalProperties:false,
      properties:{ type:{ type:'string', const:'note', required:true }, note:{ ...NOTE_SCHEMA, required:true }, placement:PLACEMENT_SCHEMA },
    })
  return { oneOf }
}
const VISUAL_EXPLAINER_ITEM_SCHEMA = Object.freeze({
  type:'object', additionalProperties:false,
  properties:{
    id:{ type:'string', required:true },
    label:{ type:'string', required:true },
    description:{ type:'string' },
    value:{ oneOf:[{ type:'number' },{ type:'string' }] },
    time:{ type:'string' },
    location:{ type:'string' },
    status:{ type:'string', enum:['planned','active','done','blocked','warning','info'] },
    group:{ type:'string' },
    parentId:{ type:'string' },
    details:{ type:'array', items:{ type:'string' } },
  },
})
const VISUAL_EXPLAINER_LINK_SCHEMA = Object.freeze({
  type:'object', additionalProperties:false,
  properties:{
    from:{ type:'string', required:true },
    to:{ type:'string', required:true },
    label:{ type:'string' },
    direction:{ type:'string', enum:['forward','both','none'] },
  },
})
const VISUAL_EXPLAINER_PORT_SCHEMA = Object.freeze({
  type:'object', additionalProperties:false,
  properties:{
    id:{ type:'string', required:true },
    side:{ type:'string', required:true, enum:['top','right','bottom','left'] },
    offset:{ type:'number' },
  },
})
const VISUAL_EXPLAINER_REGION_SCHEMA = Object.freeze({
  type:'object', additionalProperties:false,
  properties:{
    id:{ type:'string', required:true }, title:{ type:'string', required:true }, summary:{ type:'string' },
    importance:{ type:'string', enum:['primary','standard','supporting'] },
    renderer:{ type:'string', required:true, enum:['flow','timeline','hierarchy','relationship','comparison','cards','metrics','schedule','table','map','notes','matrix','embedded-html'] },
    artifactId:{ type:'string' }, items:{ type:'array', items:VISUAL_EXPLAINER_ITEM_SCHEMA }, links:{ type:'array', items:VISUAL_EXPLAINER_LINK_SCHEMA },
    layout:{
      type:'object', required:true, additionalProperties:false,
      properties:{ columnStart:{ type:'integer', required:true }, columnSpan:{ type:'integer', required:true }, rowStart:{ type:'integer', required:true }, rowSpan:{ type:'integer', required:true } },
    },
    ports:{ type:'array', items:VISUAL_EXPLAINER_PORT_SCHEMA }, showHeader:{ type:'boolean' },
  },
})
const VISUAL_EXPLAINER_ARTIFACT_SCHEMA = Object.freeze({
  type:'object', additionalProperties:false,
  properties:{
    id:{ type:'string', required:true }, title:{ type:'string', required:true }, html:{ type:'string', required:true },
    sourceFormat:{ type:'string' }, frameworkVersion:{ type:'string' }, refreshSeconds:{ type:'integer' },
  },
})
const VISUAL_EXPLAINER_ENDPOINT_SCHEMA = Object.freeze({
  type:'object', additionalProperties:false,
  properties:{ regionId:{ type:'string', required:true }, port:{ type:'string', required:true } },
})
const VISUAL_EXPLAINER_RELATION_SCHEMA = Object.freeze({
  type:'object', additionalProperties:false,
  properties:{
    id:{ type:'string', required:true }, from:{ ...VISUAL_EXPLAINER_ENDPOINT_SCHEMA, required:true }, to:{ ...VISUAL_EXPLAINER_ENDPOINT_SCHEMA, required:true },
    kind:{ type:'string', enum:['flow','drilldown','dependency','feedback','reference'] }, label:{ type:'string' },
  },
})
export const VISUAL_EXPLAINER_PLAN_SCHEMA = Object.freeze({
  type:'object', additionalProperties:false,
  properties:{
    intent:{ type:'string', enum:['explain','organize','plan'], required:true }, title:{ type:'string', required:true }, subtitle:{ type:'string' },
    takeaways:{ type:'array', items:{ type:'string' } }, regions:{ type:'array', required:true, items:VISUAL_EXPLAINER_REGION_SCHEMA },
    relations:{ type:'array', items:VISUAL_EXPLAINER_RELATION_SCHEMA }, artifacts:{ type:'array', items:VISUAL_EXPLAINER_ARTIFACT_SCHEMA },
    annotations:{ type:'array', items:{ type:'string' } },
    theme:{ type:'object', additionalProperties:false, properties:{ tone:{ type:'string', enum:['clear','warm','technical','playful'] }, accent:{ type:'string' } } },
    typography:{
      type:'object', additionalProperties:false,
      properties:{ titlePx:{ type:'integer' }, subtitlePx:{ type:'integer' }, regionTitlePx:{ type:'integer' }, bodyPx:{ type:'integer' }, captionPx:{ type:'integer' } },
    },
  },
})
export const EDIT_OPERATION_SCHEMA = Object.freeze({
  oneOf:[
    { type:'object', additionalProperties:false, properties:{ type:{ type:'string', const:'update_text', required:true }, objectId:{ type:'string', required:true }, text:{ type:'string' }, fontSize:{ type:'number' }, maxWidth:{ type:'number' }, color:{ type:'string' } } },
    { type:'object', additionalProperties:false, properties:{ type:{ type:'string', const:'move_object', required:true }, objectId:{ type:'string', required:true }, x:{ type:'number', required:true }, y:{ type:'number', required:true } } },
    { type:'object', additionalProperties:false, properties:{ type:{ type:'string', const:'resize_widget', required:true }, objectId:{ type:'string', required:true }, dimension:{ type:'string', enum:['width', 'height'], required:true }, value:{ type:'number', required:true } } },
    { type:'object', additionalProperties:false, properties:{ type:{ type:'string', const:'resize_image', required:true }, objectId:{ type:'string', required:true }, width:{ type:'number' }, height:{ type:'number' }, preserveAspect:{ type:'boolean' } } },
    { type:'object', additionalProperties:false, properties:{ type:{ type:'string', const:'arrange_objects', required:true }, objectIds:{ type:'array', items:{ type:'string' }, required:true }, layout:{ type:'string', enum:['row', 'column', 'grid'], required:true }, gap:{ type:'number' }, columns:{ type:'integer' }, origin:{ type:'object', additionalProperties:false, properties:{ x:{ type:'number', required:true }, y:{ type:'number', required:true } } } } },
    { type:'object', additionalProperties:false, properties:{ type:{ type:'string', const:'delete_object', required:true }, objectId:{ type:'string', required:true } } },
    { type:'object', additionalProperties:false, properties:{ type:{ type:'string', const:'erase_ink', required:true }, region:{ ...REGION_SCHEMA, required:true } } },
  ],
})
