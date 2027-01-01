import ts from 'typescript';
import { join } from 'node:path';
import { controllers, inventory, operations } from './api-inventory.mjs';

const F = ts.TypeFlags;
const transports = new Map([
  ['MetricsController_getMetrics', ['text/plain']],
  ['EventsController_stream', ['text/event-stream']],
  ['SalesOrdersController_streamReport', ['text/csv']],
  ['AuthAvatarsController_serveAvatar', ['image/jpeg','image/png','image/webp']],
  ['ProductImagesController_serveImage', ['image/jpeg','image/png','image/webp']],
]);

function schemaReader(checker) {
  const active = new Set();
  function read(type, location, path) {
    if (type.aliasSymbol?.name === 'JsonValue') return {$ref:'#/components/schemas/JsonValue'};
    const name = type.getSymbol()?.name;
    if (name === 'Date') return {type:'string',format:'date-time'};
    if (name === 'Decimal') return {type:'string',format:'decimal'};
    if (type.flags & F.StringLike) return {type:'string', ...(type.isStringLiteral() && {enum:[type.value]})};
    if (type.flags & F.NumberLike) return {type:'number'};
    if (type.flags & F.BooleanLike) return {type:'boolean'};
    if (type.flags & F.Null) return {nullable:true,enum:[null]};
    if (type.flags & F.Never) return {not:{}};
    if (active.has(type) || type.flags & (F.Unknown|F.Any|F.NonPrimitive)) {
      return {'x-unresolved':checker.typeToString(type)};
    }
    active.add(type);
    try {
      if (type.isUnion()) {
        const parts = type.types.filter(t=>!(t.flags & (F.Undefined|F.Null)));
        const nullable = type.types.some(t=>t.flags & F.Null);
        if (!parts.length) return {nullable:true,enum:[null]};
        if (parts.every(t=>t.isStringLiteral())) {
          return {type:'string',enum:[...new Set(parts.map(t=>t.value))].sort().concat(nullable?[null]:[]),...(nullable && {nullable})};
        }
        const unique = [...new Set(parts.map(t=>JSON.stringify(read(t,location,path))))].sort().map(s=>JSON.parse(s));
        if (unique.length===1 && unique[0].type) return {...unique[0],...(nullable && {nullable})};
        if (nullable) unique.push({nullable:true,enum:[null]});
        return unique.length===1 ? unique[0] : {anyOf:unique};
      }
      if (checker.isArrayType(type) || checker.isTupleType(type)) {
        return {type:'array',items:read(type.getNumberIndexType(),location,path+'[]')};
      }
      const properties = {};
      const required = [];
      const result = {type:'object'};
      for (const prop of type.getProperties().sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)) {
        const key = prop.name;
        if (key.startsWith('__@')) continue;
        const value = checker.getTypeOfSymbolAtLocation(prop,location);
        if (value.getCallSignatures().length) continue;
        if (['passwordHash','totpSecret','recoveryCodeHashes'].includes(key)) throw Error('Private property '+path+'.'+key);
        properties[key]=read(value,location,path+'.'+key);
        if (!(prop.flags & ts.SymbolFlags.Optional) && !(value.flags & F.Undefined) &&
            !value.types?.some(t=>t.flags & F.Undefined)) required.push(key);
      }
      if (required.length) result.required=required;
      if (Object.keys(properties).length) result.properties=properties;
      const index=type.getStringIndexType();
      if (index) result.additionalProperties=read(index,location,path+'.*');
      if (!index && !result.properties) result['x-unresolved']=checker.typeToString(type);
      return result;
    } finally {
      active.delete(type);
    }
  }
  return read;
}

export function addResponses(doc, root) {
  const config=ts.getParsedCommandLineOfConfigFile(join(root,'tsconfig.build.json'),{noEmit:true},
    {...ts.sys,onUnRecoverableConfigFileDiagnostic:d=>{throw Error(String(d.messageText))}});
  const program=ts.createProgram(config.fileNames,config.options);
  const checker=program.getTypeChecker();
  const routes=controllers(program.getSourceFiles().filter(f=>f.fileName.endsWith('.controller.ts')));
  inventory(doc,routes);
  const read=schemaReader(checker);
  const json = {$ref:'#/components/schemas/JsonValue'};
  doc.components.schemas.JsonValue = {anyOf:[
    {type:'string',nullable:true},{type:'boolean'},{type:'number'},
    {type:'array',items:json},{type:'object',additionalProperties:json},
  ]};
  doc.components.schemas.ApiErrorEnvelope = {
    type:'object', required:['statusCode','code','message','path','timestamp'],
    properties:{
      statusCode:{type:'integer'},code:{type:'string'},path:{type:'string'},
      timestamp:{type:'string',format:'date-time'},
      message:{oneOf:[{type:'string'},{type:'array',items:{type:'string'}}]},
    },
  };
  doc.components.responses = {...doc.components.responses, PublicError:{
    description:'Request failed. Use the reference header when contacting support.',
    headers:{'X-Error-Id':{schema:{type:'string',format:'uuid'}}},
    content:{'application/json':{schema:{$ref:'#/components/schemas/ApiErrorEnvelope'}}},
  }};
  for (const {op,id} of operations(doc)) {
    const failure={$ref:'#/components/responses/PublicError'};
    op.responses.default=failure;
    if (['StockMovementsController_update','StockMovementsController_remove'].includes(id)) {
      op.responses={400:failure,default:failure};
      op.deprecated=true;
      op.description='Stock movements are immutable. Submit a new adjustment instead.';
      continue;
    }
    const fn=routes.get(id).fn;
    const signature=checker.getSignatureFromDeclaration(fn);
    const type=checker.getAwaitedType(checker.getReturnTypeOfSignature(signature));
    for (const [code,response] of Object.entries(op.responses)) {
      if (!code.startsWith('2') || code==='204') continue;
      response.description ||= 'Successful response';
      if (transports.has(id)) {
        response.content=Object.fromEntries(transports.get(id).map(media=>[media,{schema:{
          type:'string', ...(media.startsWith('image/') && {format:'binary'}),
        }}]));
        continue;
      }
      if (type.flags & (F.Void|F.Undefined)) throw Error('Review empty response '+id);
      const schema=read(type,fn,id);
      const existing=response.content?.['application/json']?.schema;
      if (existing?.properties) Object.assign(schema.properties,existing.properties);
      response.content={'application/json':{schema}};
    }
  }
}
