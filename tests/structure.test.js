import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
test('HTML IDs are unique and all literal UI references exist',()=>{
  const html=read('../index.html'),app=read('../src/app.js');
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(ids.length,new Set(ids).size);
  for(const [,id] of app.matchAll(/\$\('([^']+)'\)/g)){
    assert.ok(ids.includes(id),'Missing element: '+id);
  }
  for(const [,id] of html.matchAll(/\bdata-close="([^"]+)"/g))assert.ok(ids.includes(id),'Missing dialog: '+id);
});
