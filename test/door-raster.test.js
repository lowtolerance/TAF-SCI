import test from 'node:test';
import assert from 'node:assert/strict';
import {Screen} from '@lowtolerance/taf/term/screen';
import {createDisplay} from '../src/taf/display.js';
import {Surface} from '../src/sci/surface.js';

for (const color of [16,256,'truecolor']) test('hosted SCI surface and cells '+color,()=>{
  let picture, flushes=0;
  const screen=new Screen(80,25);
  const display=createDisplay({screen,cols:80,rows:25,flush(){flushes++},
    capabilities:{color},services:{capture:f=>picture=f}});
  const scene=new Surface();
  scene.shift={x:0,y:0};
  scene.fill({x:0,y:0,w:320,h:200},12);
  assert.equal(display.paint(scene),true);
  assert.equal(flushes,1);
  assert.ok(screen.ch.some(c=>c!==' '));
  if (color===16) assert.equal(picture,undefined);
  else {
    assert.equal(picture.width,320);
    assert.equal(picture.height,240);
    assert.ok(picture.pixels instanceof Uint16Array);
    assert.equal(picture.pixels.length,76800);
    assert.equal(picture.pixels[0],0xfaaa);
  }
  display.close();
  assert.equal(picture,undefined);
});
