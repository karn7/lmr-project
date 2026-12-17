import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";
import * as access from "../lib/comparisonAccess.mjs";
import { rateWrite } from "../lib/adminRates.mjs";

const { accessFor, comparisonPage, comparisonApi, canCompare } = access;
const manager = { id: "one", role: "manager", country: "Thai" };
const admin = { role: "admin" };
const lao = { ...manager, country: "Laos" };
const staff = { ...manager, role: "staff" };

test("Thai managers can open only comparison, with only its read and save actions", () => {
  assert.equal(accessFor(manager, "/", "GET"), "compare");
  assert.equal(accessFor(manager, comparisonPage, "GET"), "allow");
  assert.equal(accessFor(manager, comparisonPage, "POST"), "deny");
  assert.equal(accessFor(manager, comparisonApi, "GET"), "allow");
  assert.equal(accessFor(manager, comparisonApi, "PUT"), "allow");
  for (const path of readdirSync(new URL("../src/app/", import.meta.url), { recursive: true })) {
    if (!/(^|\/)(page|route)\.(jsx?|tsx?)$/.test(path)) continue;
    const url = ("/" + path).replace(/\/(page|route)\.[^.]+$/, "").replace(/\[.*?\]/g, "sample") || "/";
    if (url === comparisonPage || url === "/login") continue;
    for (const method of ["GET", "POST", "PATCH", "PUT", "DELETE"]) {
      if (url === comparisonApi && ["GET","PUT"].includes(method)) continue;
      assert.notEqual(accessFor(manager, url, method), "allow", method + " " + url);
    }
  }
  for (const url of ["/api/auth/session","/api/auth/csrf","/api/auth/signout"]) {
    assert.equal(accessFor(manager, url, "GET"), "allow");
  }
  assert.equal(accessFor(manager, "/api/auth/deletelogs", "GET"), "deny");
});

test("staff, Laos managers and guests are excluded while admin keeps full access", () => {
  for (const user of [null, staff, lao, {role:"manager"}]) {
    assert.equal(canCompare(user), false);
    assert.notEqual(accessFor(user, comparisonPage, "GET"), "allow");
    assert.notEqual(accessFor(user, comparisonApi, "PUT"), "allow");
  }
  for (const url of [comparisonPage, comparisonApi, "/admin/users", "/api/admin/rates", "/laos"]) {
    assert.equal(accessFor(admin, url, "GET"), "allow");
  }
});

async function load(file, imports) {
  const module = new vm.SourceTextModule(readFileSync(new URL("../lib/" + file, import.meta.url), "utf8"));
  await module.link(name => {
    const values = imports[name];
    return new vm.SyntheticModule(Object.keys(values), function () {
      for (const key of Object.keys(values)) this.setExport(key, values[key]);
    });
  });
  await module.evaluate();
  return module.namespace;
}

test("comparison checks current account before returning rates or saving", async () => {
  let current = manager;
  const { comparisonDenied } = await load("comparisonAuth.js", {
    "next-auth/jwt": { getToken: ({req}) => req.token },
    "./comparisonAccess.mjs": access,
    "./mongodb": { connectMongoDB: async () => {} },
    "../models/user": { default: { findById: () => ({ select: () => ({ lean: () => current }) }) } },
  });
  assert.equal(await comparisonDenied({ token: manager }), null);
  for (current of [null, staff, lao]) assert.equal((await comparisonDenied({ token: manager })).status, 403);
  assert.equal((await comparisonDenied({})).status, 401);
});

test("comparison projects only Thai prices and writes only a Thai directory key", async () => {
  const writes = [];
  const row = { _id: "0123456789abcdef01234567", title: "USD", buy: 30, sell: 31, buylaos: 32, selllaos: 33,
    thaiRates: { "001": {buy: 29, sell: 30, buylaos: 20}, Laos: {buy: 40} } };
  const rows = ["001","002","999"].map(code => ({code, name: code, active:true}));
  const api = await load("adminRateStore.js", {
    "./branchStore": { readThaiBranches: async () => ({rows}) },
    "./adminRates.mjs": { rateWrite },
    "../models/post": { default: {
      find: () => ({ select: () => ({ lean: () => [row] }) }),
      updateOne: (filter, update) => { writes.push(Object.keys(update.$set)[0]); return {matchedCount:1}; },
    } },
  });
  assert.doesNotMatch(JSON.stringify(await api.adminRateData()), /laos/i);
  assert.equal((await api.adminRateData(true)).posts[0].buylaos, 32);
  for (const code of ["001","002","999","Laos","003"]) {
    const res = await api.saveThaiRate({ json:async () => ({code, id:row._id, original:{buy:30,sell:31}, buy:32, sell:33, buylaos:40}) });
    assert.equal(res.status, rows.some(r => r.code === code) ? 200 : 400);
  }
  assert.deepEqual(writes, ["thaiRates.001","thaiRates.002","thaiRates.999"]);
});

test("manager navigation and data requests stay outside the admin routes", () => {
  assert.equal(comparisonPage, "/rate-comparison");
  assert.equal(comparisonApi, "/api/rate-comparison");
  assert.equal(accessFor(manager, "/login", "GET"), "compare");
  assert.equal(accessFor(manager, "/admin/rateadmin/compare", "GET"), "compare");
  assert.equal(accessFor(admin, "/admin/rateadmin/compare", "GET"), "allow");
  for (const method of ["GET", "PUT"]) {
    assert.equal(accessFor(manager, "/api/admin/rate-comparison", method), "deny");
    assert.equal(accessFor(manager, "/api/admin/rates", method), "deny");
  }
});
