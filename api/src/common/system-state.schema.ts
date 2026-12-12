import { Schema } from 'mongoose';

/** Small key/value collection for process-wide state that must survive restarts (clock offset, mock outages). */
export interface SystemState {
  _id: string;
  value: any;
  updatedAt?: Date;
}

export const SystemStateSchema = new Schema<SystemState>(
  { _id: { type: String, required: true }, value: { type: Schema.Types.Mixed, default: {} } },
  { collection: 'system_state', timestamps: true, versionKey: false, minimize: false },
);
export const SYSTEM_STATE = 'SystemState';
