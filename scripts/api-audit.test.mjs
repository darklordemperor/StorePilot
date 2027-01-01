import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inventory,operations} from '../nestbackend/scripts/api-inventory.mjs';

test('missing IDs, repeated IDs, missing path params and dangling references fail',()=>{
  const get={operationId:'read'};
  assert.throws(()=>operations({paths:{'/':{get:{}}}}),/operationId/);
  assert.throws(()=>operations({paths:{'/':{get,post:get}}}),/duplicate/);
  assert.throws(()=>operations({paths:{'/{id}':{get}}}),/parameter/);
  assert.throws(()=>inventory({paths:{},components:{schemas:{X:{$ref:'#/missing'}}}},new Map()),/Unresolved/);
  assert.throws(()=>inventory({paths:{}},new Map([['missing',{}]])),/Missing routes/);
});
