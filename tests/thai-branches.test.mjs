import test from "node:test";
import assert from "node:assert/strict";
import { defaults, changeBranch, allowed } from "../lib/thaiBranches.mjs";

test("Thai defaults preserve original names and leading zeroes", () => {
  assert.deepEqual(defaults.map(r => [r.code,r.name]), [["001","Asawann"],["002","Central Udon"],["999","nongkhai"]]);
  assert.ok(allowed(defaults,"Thai","Central Udon"));
  assert.ok(allowed(defaults,"Thai","Admin"));
  assert.ok(allowed(defaults,"Laos","testVV"));
  assert.ok(!allowed(defaults,"Thai","testVV"));
});

test("inactive and legacy branches remain available only to existing assignees", () => {
  const rows = changeBranch(defaults,{...defaults[0],action:"edit",active:false,label:"Main"});
  assert.equal(rows[0].label,"Main");
  for (const branch of ["Asawann","Legacy"]) {
    assert.ok(!allowed(rows,"Thai",branch));
    assert.ok(allowed(rows,"Thai",branch,{country:"Thai",branch}));
    assert.ok(!allowed(rows,"Thai",branch,{country:"Laos",branch}));
  }
  assert.ok(allowed(changeBranch(rows,{...rows[0],action:"edit",active:true}),"Thai","Asawann"));
});

test("reject duplicate, invalid and renamed keys", () => {
  const row = {action:"add",name:"New",code:"003",active:true};
  assert.equal(changeBranch(defaults,row).length,4);
  for (const patch of [{code:"001"},{code:"3"},{name:" asawann "},{name:"Admin"},{action:"edit",code:"001"}])
    assert.throws(() => changeBranch(defaults,{...row,...patch}));
});
