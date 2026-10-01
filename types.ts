
export enum Category {
  ELECTRONICS = 'Électronique',
  CONSUMABLES = 'Consommables 3D/CNC',
  TOOLS = 'Petit Outillage (Main)',
  RAW_MATERIALS = 'Matières Premières',
  FURNITURE = 'Mobilier',
  OTHER = 'Autre'
}

export enum FabLabLocation {
  TLE = 'Fablab Tle',
  PREMIERE = 'Fablab 1ère',
  SI = 'Fablab SI',
  RESERVE = 'Réserve'
}

export enum StockStatus {
  IN_STOCK = 'En stock',
  LOW_STOCK = 'Stock faible',
  OUT_OF_STOCK = 'Rupture',
  ORDERED = 'Commandé'
}

export enum StockMovementType {
  CREATION = 'Création',
  ADDITION = 'Ajout',
  REMOVAL = 'Retrait',
  ADJUSTMENT = 'Ajustement'
}

export interface StockHistoryEntry {
  id: string;
  date: string;
  type: StockMovementType;
  quantityChange: number;
  remainingQuantity: number;
  user: string;
  project?: string;
}

export interface InventoryItem {
  id: string;
  name: string;
  description: string;
  category: Category;
  quantity: number;
  minQuantity: number;
  location: string;
  lastUpdated: string;
  pricePerUnit?: number;
  isOpened?: boolean;
  brand?: string;
  color?: string;
  reference?: string;
  openedQuantity?: number;
  // Niveau restant moyen des unités entamées, en % (bobine, flacon…)
  openedLevel?: number;
  // Conservation : date d'ouverture de la plus ancienne unité entamée (ISO),
  // date de péremption (AAAA-MM-JJ) et durée max une fois ouvert (jours)
  openedAt?: string;
  expiryDate?: string;
  maxOpenDays?: number;
  // Approvisionnement
  supplier?: string;
  purchaseUrl?: string;
  leadTimeDays?: number;
  // Inventaire physique : date ISO du dernier comptage
  lastCountedAt?: string;
  history: StockHistoryEntry[];
}

export enum MachineStatus {
  OPERATIONAL = 'Opérationnelle',
  MAINTENANCE_REQ = 'Maintenance Requise',
  IN_MAINTENANCE = 'En Maintenance',
  BROKEN = 'Hors Service'
}

export interface Machine {
  id: string;
  name: string;
  model: string;
  serialNumber?: string;
  purchaseDate?: string;
  status: MachineStatus;
  location: string;
  image?: string;
  images?: string[];
  technicalSheetUrl?: string;
  notes?: string;
  usageGuide?: string;
}

export enum MaintenanceType {
  PREVENTIVE = 'Préventive',
  CORRECTIVE = 'Corrective',
  UPGRADE = 'Amélioration'
}

export interface MaintenanceTicket {
  id: string;
  machineId: string;
  machineName: string;
  dateCreated: string;
  status: 'Open' | 'In Progress' | 'Done';
  type: MaintenanceType;
  description: string;
  assignedToId?: string;
  performedBy?: string;
  partsUsed?: string;
  cost?: number;
  resolutionDate?: string;
  notes?: string;
}

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: 'Admin' | 'Membre' | 'Stagiaire' | 'Élève';
  canManageStock: boolean;
  avatarColor: string;
}

export interface LoanRecord {
  id: string;
  itemId: string;
  itemName: string;
  quantity: number;
  borrowerName: string;
  borrowerClass: string;
  dateOut: string;
  expectedReturn: string;
  returnedAt?: string;
  notes?: string;
  managedBy: string;
}

export type ReservationStatus = 'Confirmée' | 'En attente' | 'Annulée' | 'Terminée' | 'En cours';

export interface Reservation {
  id: string;
  machineId: string;
  machineName: string;
  reservedBy: string;
  reservedClass: string;
  dateStart: string;
  dateEnd: string;
  purpose: string;
  status: ReservationStatus;
}

export interface PrinterStatus {
  serial: string;
  name: string;
  state: string;
  percent: number;
  remaining_min: number;
  nozzle_temp: number;
  bed_temp: number;
  updated_at: string;
}

export interface AppSettings {
  mode: 'supabase';
  supabaseUrl: string;
  supabaseKey: string;
  emailjsServiceId?: string;
  emailjsTemplateId?: string;
  emailjsPublicKey?: string;
}
