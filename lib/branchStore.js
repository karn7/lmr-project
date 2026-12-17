import mongoose from "mongoose";
import { connectMongoDB } from "./mongodb";
import { defaults, allowed } from "./thaiBranches.mjs";

export async function readThaiBranches() {
  await connectMongoDB();
  const collection = mongoose.connection.collection("branches");
  const current = await collection.findOne({ _id: "Thai" });
  return { collection, rows: current?.rows ?? defaults, version: current?.version ?? 0 };
}

export async function validAssignment(country, branch, previous) {
  const rows = country === "Thai" && branch !== "Admin" &&
    !(previous?.country === country && previous?.branch === branch)
    ? (await readThaiBranches()).rows : [];
  return allowed(rows, country, branch, previous);
}
