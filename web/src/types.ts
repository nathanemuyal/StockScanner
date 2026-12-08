import type { Timestamp } from "firebase/firestore";

export interface Product {
  sku: string;
  barcode: string;
  description: string;
  location: string;
  /** every other column of the original Excel, kept for export round-trip */
  extra: Record<string, string>;
}

export type QuantityType = "יחידות" | "חבילות" | "משולב";
export type UserStatus = "pending" | "approved" | "blocked";
export type AreaMode = "assigned" | "self";

export interface AdminsConfig { uids: string[] }

export interface SettingsConfig {
  joinToken: string;
  areaMode: AreaMode;
  catalogVersion: number;
  catalogChunks: number;
  catalogFileName: string;
  catalogUploadedAt: Timestamp | null;
}

export interface CatalogChunk { idx: number; version: number; products: Product[] }

export interface Area {
  id: string;
  name: string;
  locationPrefixes: string[];
  assignedUid: string | null;
  createdAt?: Timestamp | null;
}

export interface UserDoc {
  uid: string;
  name: string;
  phone: string;
  status: UserStatus;
  areaId: string | null;
  joinToken: string;
  createdAt?: Timestamp | null;
  lastSeen?: Timestamp | null;
}

export interface CountDoc {
  sku: string;
  barcode: string;
  description: string;
  location: string;
  areaId: string | null;
  uid: string;
  userName: string;
  quantityType: QuantityType;
  packageContent: number;
  packageCount: number;
  looseUnits: number;
  quantity: number;
  updatedAt?: Timestamp | null;
}

export interface QuantityInput {
  quantityType: QuantityType;
  packageContent?: number;
  packageCount?: number;
  looseUnits?: number;
  /** used for "יחידות" */
  units?: number;
}

export interface ParseError { row: number; message: string }
