import mongoose, { Schema } from "mongoose";

const recordSchema = new Schema({
  docNumber: String, // เช่น B680417001
  recordedAt: Date,
  recordedBy: String,
  batchId: String,
  batchCashMode: String,
  batchShiftId: Schema.Types.ObjectId,
  settlementCurrency: String,
  sourceImportId: Schema.Types.ObjectId,
  sourceReference: String,
  sourceTotal: Number,
  sourceTotalsOverride: Boolean,
  sourceOverrideBy: String,
  sourceOverrideAt: Date,
  docNumberHistory: [{ from: String, to: String, changedAt: Date, changedBy: String, reason: String, batchId: String }],
  customerId: String, // รหัสลูกค้าเชื่อมกับ customer collection (เช่น idNumber)
  customerName: String,
  employee: String,
  employeeCode: String,
  employeeCode: String,
  branch: String,
  shiftNo: String,
  date: String,
  total: Number,
  payType: String, // "P" หรือ "NP"
  payMethod: {
    type: String, // "cash" หรือ "transfer"
  },
  payMethodNote: String,
  receiveMethod: {
    type: String, // "cash" หรือ "transfer"
  },
  receiveMethodNote: String,
  note: String,
  signatureRequired: Boolean,
  signatureConfirmed: Boolean,
  items: [
    {
      
      currency: String,
      unit: String,
      rate: Number,
      amount: Number,
      total: Number,
      documentTotal: Number,
    }
  ],
  customerSignature: {
    image: Buffer,
    addedAt: Date,
    addedBy: String,
    source: String,
    sourceRecordId: Schema.Types.ObjectId,
    contentType: {
      type: String,
      default: "image/png"
    }
  },
  createdAt: { type: Date, default: Date.now }
}, { timestamps: false });

recordSchema.index({ createdAt: -1 });

const Record = mongoose.models.Record || mongoose.model("Record", recordSchema);
export default Record;
