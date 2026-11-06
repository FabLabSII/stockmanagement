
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
  // Détail lisible (ex. déduction de filament : « Impression « roue » : 12,5 g »)
  note?: string;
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
  // Filament : poids net d'une bobine (g, 1000 par défaut) et bobines RFID Bambu reconnues comme cet article
  spoolNetWeightG?: number;
  rfidSpools?: string[];
  // Poids d'une bobine vide (g, pour l'étalonnage par pesée) et grammes restants dans les bobines entamées
  // (valeur exacte après pesée ou déduction ; openedLevel en est l'arrondi en %)
  spoolTareG?: number;
  openedRemainingG?: number;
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
  // Rang d'affichage dans « Parc Machines » (glisser-déposer) ; sans rang : après les autres
  order?: number;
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

// Bobine chargée dans l'AMS (A1…D4) ou sur le support externe (Ext), publiée par le pont
export interface AmsSpool {
  slot: string;
  type: string;            // PLA, PETG…
  brand: string | null;    // « PLA Basic »… (bobines Bambu)
  color: string | null;    // RRGGBB
  remain: number | null;   // % restant (bobines Bambu RFID), null si inconnu
  uuid: string | null;     // identifiant RFID unique de la bobine
  weight: number | null;   // poids nominal (g)
  active: boolean;         // en cours d'utilisation
}

// Filament consommé par une impression archivée (une ligne par bobine)
export interface FilamentUse {
  slot: string | null;
  type: string | null;
  brand: string | null;
  color: string | null;
  uuid: string | null;
  weight: number | null;
  remain_start: number | null;
  remain_end: number | null;
  used_g: number | null;
  used_m: number | null;
  // « fichier » (trancheur), « fichier (40 %) » (prorata), « ams » (baisse du % RFID), null : à saisir
  source: string | null;
}

// État d'un article avant / après une déduction de filament (pour l'annulation)
export interface StockLevelSnapshot {
  quantity: number;
  openedQuantity?: number;
  openedLevel?: number;
  openedAt?: string;
  isOpened?: boolean;
  openedRemainingG?: number;
}

// Journal du stock (table stock_audit, tenue par la base ; lecture réservée au superadmin)
export interface StockAuditFields extends StockLevelSnapshot { minQuantity?: number }
export interface StockAuditEntry {
  id: number;
  at: string;
  actor: string | null;          // e-mail de l'auteur ('' : SQL Editor ou service)
  item_id: string;
  item_name: string | null;
  action: 'insert' | 'update' | 'delete';
  before: StockAuditFields | null;
  after: StockAuditFields | null;
  entry: Partial<StockHistoryEntry> | null;
  old_data: InventoryItem | null;
}

export interface StockDeductionLine {
  item_id: string;
  item_name: string;
  grams: number;
  slot: string | null;
  uuid: string | null;      // bobine RFID associée à l'article à cette occasion
  linked: boolean;          // l'association RFID a été créée par cette déduction
  before: StockLevelSnapshot;
  after: StockLevelSnapshot;
}

export interface StockDeduction {
  by: string;
  at: string;
  lines: StockDeductionLine[];
}

export interface PrinterStatus {
  serial: string;
  name: string;
  state: string;
  percent: number;
  remaining_min: number;
  nozzle_temp: number;
  bed_temp: number;
  // Nom de la pièce en cours (ou de la dernière imprimée), envoyé par le pont Raspberry
  job_name?: string | null;
  // Éclairage de la chambre (null : l'imprimante n'en signale pas)
  light?: 'on' | 'off' | null;
  ams?: AmsSpool[] | null;
  // Fichier de l'impression en cours (ou de la dernière) : vignette, objets, titre
  job_meta?: JobMeta | null;
  updated_at: string;
}

// Contenu du fichier .3mf d'une impression, lu par le pont dès son démarrage
export interface JobObject {
  name: string;          // nom de l'objet dans Bambu Studio (sans extension)
  count: number;         // exemplaires sur le plateau
  skipped?: number;      // exemplaires annulés pendant l'impression
}
export interface JobMeta {
  thumb?: string;        // vignette du plateau : chemin dans le stockage print-thumbnails
  objects?: JobObject[];
  object_count?: number; // total des objets (la liste est limitée à 40 noms)
  title?: string;        // titre du projet (modèles MakerWorld…)
  designer?: string;
  plate?: number;
  plate_name?: string;
  prediction_min?: number;   // durée prévue par le trancheur
  weight_g?: number;         // masse prévue par le trancheur
}

// Archive des impressions (table print_jobs), écrite par le pont Raspberry en fin d'impression
export interface PrintJob {
  id: number;
  printer_serial: string;
  printer_name: string;
  job_name: string | null;
  result: 'finished' | 'failed' | 'cancelled';
  started_at: string | null;
  ended_at: string;
  error_code: string | null;
  reservation_id: string | null;
  reserved_by: string | null;
  // Informations complétées dans FabStock
  launched_by?: string | null;   // qui a lancé l'impression (la réservation n'existe pas toujours)
  project?: string | null;
  class_name?: string | null;
  makers?: string | null;
  material?: string | null;
  filament_g?: number | null;
  filaments?: FilamentUse[] | null;   // bobines utilisées, remplies par le pont
  job_meta?: JobMeta | null;          // vignette, objets, titre (fichier de l'impression, lu par le pont)
  stock_deduction?: StockDeduction | null;   // filament retiré du stock (validé dans FabStock)
  notes?: string | null;
  photos?: string[] | null;
  annotated_by?: string | null;
  annotated_at?: string | null;
  shared_with?: string[] | null;
  shared_by?: string | null;
  shared_at?: string | null;
}

export type PrintJobDetails = Pick<PrintJob, 'launched_by' | 'project' | 'class_name' | 'makers' | 'material' | 'filament_g' | 'notes'>;

export interface AppSettings {
  mode: 'supabase';
  supabaseUrl: string;
  supabaseKey: string;
  emailjsServiceId?: string;
  emailjsTemplateId?: string;
  emailjsPublicKey?: string;
}
