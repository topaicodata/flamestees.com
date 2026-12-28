import { Inquiry } from "../models/inquiry.js";
import mongoose from "mongoose";

export function inquiriesEnabled() {
  return mongoose.connection.readyState === 1;
}
export async function createInquiry(payload) {
  if (!inquiriesEnabled()) {
    const error = new Error("Inquiries are not enabled in this preview.");
    error.status = 503;
    throw error;
  }
  return Inquiry.create(payload);
}
