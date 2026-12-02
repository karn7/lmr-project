import mongoose, { Schema } from 'mongoose';

const schema = new Schema({
  // Hide legacy images, if any. New uploads never persist image bytes.
  image: { type: Buffer, select: false },
  imageHash: { type: String, required: true, unique: true },
  contentType: { type: String, required: true },
  fileName: String,
  uploadedBy: String,
  extraction: Schema.Types.Mixed,
  extractionModel: String,
  extractedAt: Date,
  // Set only when the reviewed document is committed with its W bill.
  documentKey: { type: String, unique: true, sparse: true },
  recordId: Schema.Types.ObjectId,
  savedAt: Date,
  reviewedData: Schema.Types.Mixed,
}, { timestamps: true });
export default mongoose.models.ScbImport || mongoose.model('ScbImport', schema);
