import type { Timestamp } from "firebase/firestore";

export interface Product {
  sku: string;
  barcode: string;
  description: string;
  location: string;
  /** every other column of the original Excel, kept for export round-trip */
  extra: Record<string, string>;
  /** extra barcodes of this sku from the "ברקודים כפולים" sheet (Android BarcodeEntity rows) */
  barcodes?: BarcodeInfo[];
  /** added by hand in the admin catalog tab (extraProducts), not by the Excel import */
  manual?: boolean;
  /** set when loading: comes from the secondary catalog, because the main one has no such מקט */
  secondary?: boolean;
}

export type BarcodeRole = "בודד" | "אריזה" | "מעורב";

/** What a scan of a barcode means (Android BarcodeEntity). `seq` = row order inside the sheet. */
export interface BarcodeInfo {
  barcode: string;
  role: BarcodeRole;
  /** units per package; 0 for בודד */
  content: number;
  seq?: number;
}

/** Same strings as Android ProductEntity.TYPE_UNITS / TYPE_PACKAGE / TYPE_MIXED */
export type QuantityType = "יחידות" | "אריזות" | "מעורב";
export type UserStatus = "pending" | "approved" | "blocked";
export type AreaMode = "assigned" | "self";

export interface AdminsConfig { uids: string[] }

export interface SettingsConfig {
  /** legacy: the token moved to config/join */
  joinToken?: string;
  areaMode: AreaMode;
  catalogVersion: number;
  catalogChunks: number;
  catalogFileName: string;
  catalogUploadedAt: Timestamp | null;
  /** secondary catalog: only fills in מקטים missing from the main one. chunks = 0: removed */
  secondaryVersion?: number;
  secondaryChunks?: number;
  secondaryFileName?: string;
  secondaryUploadedAt?: Timestamp | null;
}

export interface CatalogChunk { idx: number; version: number; products: Product[] }
/** A chunk of the secondary catalog. No `version` field, so that queries for the main catalog's chunks never see it. */
export interface SecondaryChunk { idx: number; secondaryVersion: number; products: Product[] }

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
  /** left by an older version, which stopped the worker on a full shelf. Ignored; removed when the alert is closed. */
  hold?: { alertId: string; location: string; at?: Timestamp | null } | null;
  /** same older version: ignored */
  allowedShelves?: string[];
  /** promoted to admin. Only tells the worker's open app to look at config/admins, which is what gives the access. */
  admin?: boolean;
  /** uid of the admin who blocked them; one the owner blocked can be unblocked or deleted only by the owner (rules) */
  blockedBy?: string;
}

/**
 * alerts/{id}: an unusual count the admins should know about. "shelf" = more than 10 מקטים by one worker on one shelf
 * (the worker is held); "streak" = more than 3 shelves in a row with more than 7 מקטים each (information only).
 */
export interface AlertDoc {
  type: "shelf" | "streak";
  uid: string;
  userName: string;
  location: string;
  /** מקטים on the shelf when the alert was raised */
  skus: number;
  /** streak: the shelves in a row, newest first (at most 20) and how many there were */
  shelves?: { location: string; skus: number }[];
  inRow?: number;
  status: "open" | "done";
  createdAt?: Timestamp | null;
  resolvedAt?: Timestamp | null;
  resolvedBy?: string;
  countAction?: "keep" | "delete";
  workerAction?: "release" | "block";
  /** what was deleted with the decision, kept as a record */
  deleted?: { sku: string; barcode: string; description: string; quantity: number }[];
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
  /** a better product name suggested by a worker: a remark for the admin and the export, the catalog is not changed */
  nameNote?: string;
  /** who suggested it (another worker may have counted the row since) */
  nameNoteBy?: string;
  /** first time this (location, sku, barcode) row was counted: Android rowOrder */
  createdAt?: Timestamp | null;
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

export type UnknownStatus = "open" | "linked" | "added" | "rejected";

/**
 * A barcode a worker scanned that is not in the catalog, or a product whose barcode the worker could not find
 * (empty `barcode` + `photo`); waits for the admin.
 */
export interface UnknownItem {
  /** empty when the worker found no barcode and sent a photo instead */
  barcode: string;
  /** JPEG data URL of the product; the app always sends one (items sent by older versions may have none) */
  photo?: string;
  description: string;
  /** total units */
  quantity: number;
  /** how the worker counted it, as in CountDoc; items sent by older versions have none (plain units) */
  quantityType?: QuantityType;
  packageContent?: number;
  packageCount?: number;
  looseUnits?: number;
  /** total units the worker sent, kept when an admin corrected the quantity */
  sentQuantity?: number;
  location: string;
  areaId: string | null;
  uid: string;
  userName: string;
  status: UnknownStatus;
  sku?: string;
  createdAt?: Timestamp | null;
}

/**
 * extraProducts/{sku}: a מקט missing from the Excel, added by hand by the owner in the catalog tab (`manual: true`).
 * Kept outside the catalog chunks, so a new Excel import does not wipe it. Older docs (no `manual`) are read-only.
 */
export type ExtraProductDoc = Product & { manual?: boolean; createdBy?: string; createdAt?: Timestamp | null };
