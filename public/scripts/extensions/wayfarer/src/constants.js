export const MODULE = 'wayfarer';
export const PROMPT_KEY = 'wayfarer';
export const SCHEMA_VERSION = 1;

export const TIERS = ['Intrinsic', 'Common', 'Extra', 'Unique', 'Ultimate'];

export const TEMPLATES = {
    tier: {
        label: 'Tier ladder',
        heroTier: 'Common',
        resources: [
            { key: 'hp', label: 'HP', cur: 100, max: 100 },
            { key: 'mp', label: 'MP', cur: 50, max: 50 },
        ],
        stats: {},
    },
    d20: {
        label: 'd20 sheet',
        heroTier: 'Common',
        resources: [
            { key: 'hp', label: 'HP', cur: 12, max: 12 },
            { key: 'mp', label: 'MP', cur: 4, max: 4 },
        ],
        stats: { might: 10, wits: 10, heart: 10 },
        level: 1,
        xp: 0,
        xpMax: 300,
    },
    freeform: {
        label: 'Freeform',
        heroTier: 'Common',
        resources: [],
        stats: {},
    },
};

export const DEFAULT_SETTINGS = {
    directorProfileId: '432b3e02-09e4-4bf0-a93c-662c9f8d5f7c',
    chroniclerProfileId: '',
    continuityProfileId: '',
    autoChronicler: true,
    chronicleEvery: 6,
    autoLore: true,
    loreLimit: 6,
    strict: false,
    autoDirector: true,
    budget: 700,
    maxOps: 14,
    maxMemoryPerTurn: 5,
    maxFactsPerTurn: 2,
    showEchoes: true,
    checks: true,
    checkDie: 20,
    checkMod: 'dnd',
    checkDc: 12,
    dockSide: 'right',
    dockOpen: false,
};

export const OP_LIMIT = 14;
export const EVIDENCE_LIMIT = 420;
