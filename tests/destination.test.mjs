import test from 'node:test';
import assert from 'node:assert/strict';
import { destination } from '../cardfolio/destination.js';

test('custom toggle off omits saveAs and ignores any saved custom locations', () => {
  for (const preferences of [undefined, {}, {custom: false, destination:'ask'},
    {custom:false, destination:'folder', folder:'Saved'}, {custom:false, destination:'folder', folder:'../Backup'}]) {
    assert.deepEqual(destination(preferences), {prefix:'',options:{}});
  }
});

test('Save As can be enabled independently of a saved subfolder', () => {
  assert.deepEqual(destination({custom:true, destination:'ask', folder:'Saved'}), {prefix:'',options:{saveAs:true}});
});

test('relative subfolders are normalized and skip the picker', () => {
  for (const folder of ['Game data/Exports','Game data\\Exports']) {
    assert.deepEqual(destination({custom:true, destination:'folder', folder}), {prefix:'Game data/Exports/', options:{saveAs:false}});
  }
});

test('unsafe folder names and absolute paths are rejected', () => {
  for (const folder of ['','../other','./here','/home/a','C:\\desktop','\\server','a//b','a/b.','a/../b','NUL','CON.txt','x:y','~/Desktop']) {
    assert.throws(() => destination({custom:true, destination:'folder',folder}));
  }
});
