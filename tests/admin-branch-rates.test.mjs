import test from "node:test";
import assert from "node:assert/strict";
import { rateFor, rateWrite, price } from "../lib/adminRates.mjs";
import { compareRates, formatRateDifference } from "../lib/superrich-rates.mjs";
import { defaults } from "../lib/thaiBranches.mjs";

const row = { _id: "0123456789abcdef01234567", title: "USD", content: "100-50",
  buy: 32, sell: 33, buylaos: 12, thaiRates: { "002": { buy: 33.1, sell: 33.5 } } };
const body = { code: "002", id: row._id, buy: "33.21", sell: "33.42", original: rateFor(row, "002") };

test("branch comparison handles live drafts, empty fields and SuperRich denominations", () => {
  const [match] = compareRates([row], [{ currency: "USD", denomination: "100", buy: 33, sell: 33.6 }]);
  assert.equal(match.ours._id, row._id);
  assert.equal(formatRateDifference(rateFor(match.ours,"001").buy, match.superrich.buy), "-1.00");
  assert.equal(formatRateDifference(rateFor(match.ours,"002").buy, match.superrich.buy), "+0.10");
  assert.equal(formatRateDifference(price(body.buy), match.superrich.buy), "+0.21");
  assert.equal(formatRateDifference(price(body.sell), match.superrich.sell), "-0.18");
  assert.equal(formatRateDifference(price(""), match.superrich.sell), "—");
  assert.equal(formatRateDifference(price("0.001488"), 0.00147), "+0.000018");
});

test("only the selected Thai branch changes and an older price is checked", () => {
  const { update, filter } = rateWrite({ ...body, buylaos: 42, title: "GBP" }, defaults);
  assert.deepEqual(update, { $set: { "thaiRates.002": { buy: 33.21, sell: 33.42 } } });
  assert.equal(filter.$or[0]["thaiRates.002.buy"], 33.1);
  assert.equal(filter.$or[1]["thaiRates.002"].$exists, false);
  assert.equal(filter._id, row._id);
  for (const patch of [{code:"003"}, {code:"$set"}, {buy:""}, {sell:-1}, {original:null}, {buy:Infinity}])
    assert.equal(rateWrite({...body,...patch}, defaults), null);
});
