import { Schema } from 'mongoose';

/** One document (_id "engine") holding all runtime configuration, versioned for optimistic concurrency. */
export const SettingsSchema = new Schema(
  { _id: { type: String }, version: { type: Number, required: true }, config: { type: Schema.Types.Mixed, required: true }, updatedBy: String },
  { collection: 'settings', timestamps: true, versionKey: false, minimize: false },
);
export const SETTINGS = 'Settings';
