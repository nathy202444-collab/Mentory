import type { DocumentPrefixes } from '../types/mentory';

export interface SeedCategoryDefinition {
  code: string;
  name: string;
  description: string;
  subcategories: string[];
}

export const PRELOADED_AUTOMOTIVE_CATEGORIES: SeedCategoryDefinition[] = [
  {
    code: 'ENG',
    name: 'Engine Parts',
    description: 'Internal combustion components, sealing kits, and timing drives.',
    subcategories: ['Pistons', 'Gaskets', 'Belts and kits'],
  },
  {
    code: 'FLT',
    name: 'Filters',
    description: 'Lubrication, intake air, and fuel filtration elements.',
    subcategories: ['Oil filters', 'Air filters', 'Fuel filters'],
  },
  {
    code: 'BRK',
    name: 'Brakes',
    description: 'Friction pads, shoes, rotors, and hydraulic braking components.',
    subcategories: ['Brake pads', 'Brake shoes', 'Brake discs'],
  },
  {
    code: 'SUS',
    name: 'Suspension',
    description: 'Dampers, struts, bushings, and suspension articulation joints.',
    subcategories: ['Shock absorbers', 'Ball joints'],
  },
  {
    code: 'STR',
    name: 'Steering',
    description: 'Steering linkage, rack ends, and tie rod assemblies.',
    subcategories: ['Tie rods'],
  },
  {
    code: 'ELC',
    name: 'Electrical',
    description: 'Charging, starting, ignition, and engine management sensors.',
    subcategories: ['Alternators', 'Starters', 'Sensors'],
  },
  {
    code: 'CLG',
    name: 'Cooling System',
    description: 'Thermal management, coolant circulation, and heat exchangers.',
    subcategories: ['Radiators', 'Thermostats', 'Water pumps'],
  },
  {
    code: 'FUL',
    name: 'Fuel System',
    description: 'Fuel delivery pumps, pressure regulators, and injectors.',
    subcategories: ['Fuel pumps', 'Injectors'],
  },
  {
    code: 'TRN',
    name: 'Transmission',
    description: 'Clutch assemblies, driveline couplings, and gearbox parts.',
    subcategories: ['Clutch kits', 'Transmission parts'],
  },
  {
    code: 'ACC',
    name: 'Accessories',
    description: 'Visibility components, exterior trim, and general vehicle accessories.',
    subcategories: ['Wipers', 'Mirrors', 'Other accessories'],
  },
  {
    code: 'LUB',
    name: 'Lubricants',
    description: 'Synthetic and mineral engine oils, greases, and service fluids.',
    subcategories: ['Engine oils', 'Grease', 'Other fluids'],
  },
  {
    code: 'BDY',
    name: 'Body Parts',
    description: 'Panels, bumpers, grilles, lamps, and structural body hardware.',
    subcategories: [],
  },
];

export const DEFAULT_DOCUMENT_PREFIXES: DocumentPrefixes = {
  quotation: 'QTN',
  salesOrder: 'SO',
  invoice: 'INV',
  receipt: 'RCT',
  purchaseOrder: 'PO',
  goodsReceived: 'GRN',
  creditNote: 'CN',
};

export const DEFAULT_PAYMENT_METHODS: string[] = [
  'Cash',
  'Bank transfer',
  'Mobile money',
  'Other',
];

export const UNIT_OF_MEASURE_OPTIONS: string[] = [
  'Piece (pcs)',
  'Set',
  'Pair',
  'Kit',
  'Litre (L)',
  'Bottle',
  'Kilogram (kg)',
  'Box',
  'Metre (m)',
];

export const ROLE_LABELS: Record<string, string> = {
  platform_admin: 'Platform Super Administrator',
  owner: 'Organization Owner',
  manager: 'Organization Manager',
  inventory_staff: 'Inventory Staff',
  sales_staff: 'Sales Staff',
  user: 'Regular User',
};
