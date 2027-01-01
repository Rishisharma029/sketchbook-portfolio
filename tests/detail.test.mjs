import test from 'node:test';
import assert from 'node:assert/strict';
import { detailMap, enhance } from '../src/detail.ts';

test('flat colors stay unchanged even on narrow pages', () => {
  for (const [w,h] of [[1,1],[2,70],[81,3]]) {
    const data = new Uint8ClampedArray(Array(w*h).fill([145,94,26,167]).flat());
    assert.deepEqual(enhance(data, detailMap(data,w,h),2), data);
  }
});

test('a faint one-pixel line gains contrast without altering source or alpha', () => {
  const data = new Uint8ClampedArray(200*40*4).fill(220);
  for (let y=0; y<40; y++) data.fill(205, (y*200+96)*4, (y*200+96)*4+3);
  const original = data.slice();
  const map = detailMap(data,200,40);
  const fine = enhance(data,map,1), ultra = enhance(data,map,2);
  assert.ok(ultra[384] < fine[384] && fine[384] < data[384]);
  assert.equal(ultra[387],220);
  assert.deepEqual(enhance(data,map,0),original);
  assert.deepEqual(data,original);
});
