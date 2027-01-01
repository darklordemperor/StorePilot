import ts from 'typescript';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const methods = ['get','post','patch','put','delete','head','options'];
const decorators = node => (ts.getDecorators(node) ?? []).map(item => item.expression).filter(ts.isCallExpression);
const named = (node, name) => decorators(node).find(call => call.expression.getText() === name);

export function controllers(sources) {
  const routes = new Map();
  for (const file of sources) {
    for (const type of file.statements.filter(ts.isClassDeclaration)) {
      const prefix = named(type, 'Controller');
      if (!prefix) continue;
      for (const fn of type.members.filter(ts.isMethodDeclaration)) {
        const route = decorators(fn).find(call => [...methods,'sse'].includes(call.expression.getText().toLowerCase()));
        if (!route) continue;
        const id = type.name.text + '_' + fn.name.getText();
        const path = ['/api', prefix.arguments[0]?.text, route.arguments[0]?.text].filter(Boolean)
          .join('/').replace(/:(\w+)/g, '{$1}');
        const method = route.expression.getText().toLowerCase().replace(/^sse$/, 'get');
        if (routes.has(id)) throw Error('Duplicate controller method ' + id);
        const body = fn.parameters.find(param => named(param,'Body'));
        routes.set(id, {fn, path, method, body:body?.type?.getText(), excluded:!!named(fn,'ApiExcludeEndpoint')});
      }
    }
  }
  return routes;
}

export function operations(doc) {
  const seen = new Set();
  const rows = [];
  for (const [path, item] of Object.entries(doc.paths)) {
    for (const [method, op] of Object.entries(item)) {
      if (!methods.includes(method)) continue;
      const id = op.operationId;
      if (!id || seen.has(id)) throw Error('Missing or duplicate operationId at ' + method + ' ' + path);
      seen.add(id);
      const params = [...(item.parameters ?? []), ...(op.parameters ?? [])];
      for (const [,key] of path.matchAll(/\{([^}]+)\}/g)) {
        if (!params.some(p => p.in === 'path' && p.name === key && p.required)) throw Error(id + ' missing path parameter ' + key);
      }
      rows.push({path,method,id,op,params});
    }
  }
  return rows;
}

export function inventory(doc, routes) {
  JSON.stringify(doc, (key,value) => {
    if (key === '$ref' && (!value.startsWith('#/') || !value.slice(2).split('/').reduce((o,k)=>o?.[k],doc)))
      throw Error('Unresolved reference ' + value);
    return value;
  });
  const rows = operations(doc).map(({id,path,method,op,params})=>{
    const route = routes.get(id);
    if (!route || route.excluded || route.method !== method || route.path !== path)
      throw Error('Route mismatch ' + id + ' ' + method + ' ' + path + ' vs ' + route?.path);
    const dto = op.requestBody?.content?.['application/json']?.schema?.$ref?.split('/').at(-1);
    const success = Object.entries(op.responses).filter(([code])=>/^2/.test(code));
    const media = success.flatMap(([,response]) => Object.entries(response.content ?? {})
      .filter(([,entry])=>entry.schema).map(([type])=>type));
    const unresolved=[];
    function visit(node,field) {
      if(!node || typeof node!=='object') return;
      if(node['x-unresolved']) unresolved.push({field,type:node['x-unresolved']});
      for(const [key,value] of Object.entries(node)) visit(value,field+'.'+key);
    }
    visit(op.responses,id);
    if(route.body!==dto) throw Error('Body DTO mismatch '+id);
    return {id,method,path,unresolved,parameters:params.length,dto,body:route.body,media,
      statuses:success.map(([code])=>code),error:!!op.responses.default};
  });
  const excluded = [...routes].filter(([,r])=>r.excluded).map(([id])=>id).sort();
  const missing = [...routes.keys()].filter(id=>!excluded.includes(id)&&!rows.some(r=>r.id===id));
  if (missing.length) throw Error('Missing routes '+missing.join(', '));
  const counts = {paths:Object.keys(doc.paths).length,operations:rows.length,schemas:Object.keys(doc.components.schemas).length,
    bodies:rows.filter(r=>r.body).length,documentedBodies:rows.filter(r=>r.dto).length,
    parameters:rows.reduce((n,r)=>n+r.parameters,0),responses:rows.filter(r=>r.media.length).length,
    unresolved:rows.reduce((n,r)=>n+r.unresolved.length,0),
    errorContracts:rows.filter(r=>r.error).length};
  return {counts,excluded,rows};
}

export function readControllers(dir) {
  return controllers(readdirSync(dir,{recursive:true}).filter(p=>p.endsWith('.controller.ts'))
    .map(p=>ts.createSourceFile(p,readFileSync(join(dir,p),'utf8'),ts.ScriptTarget.Latest,true)));
}
