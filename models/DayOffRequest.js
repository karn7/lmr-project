import mongoose, { Schema } from "mongoose";

const dayOffRequestSchema = new Schema({
  // One request per account and calendar day, including simultaneous clicks.
  _id: String,
  accountId: { type: String, required: true },
  date: { type: String, required: true },
  employee: String,
  employeeCode: String,
  branch: String,
  country: String,
  status: { type: String, default: "pending" },
  reviewedBy: String,
  reviewedAt: Date,
  requestedAt: { type: Date, default: Date.now },
}, { collection: "day_off_requests", versionKey: false });

export default mongoose.models.DayOffRequest || mongoose.model("DayOffRequest", dayOffRequestSchema);
