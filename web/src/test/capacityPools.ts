import type { CapacityPool } from "../api/capacityPools";

/** A pool of the registry as the server answers it. */
const poolOf = (id: number, name: string, isDefault = false): CapacityPool => ({ id, name, description: null, isDefault, createdAt: 1, updatedAt: 1 });

/** The registry of a plan that has one pool (the default): a page that reads it draws no pool field. */
export const ONE_POOL = { items: [poolOf(1, "Product", true)] };

/** The registry of a plan that has two pools: a page that reads it offers the pool filter. */
export const TWO_POOLS = { items: [poolOf(2, "Maintenance"), poolOf(1, "Product", true)] };
