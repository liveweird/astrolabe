package ch.nokillswit

/**
 * The one-pool world of the kernel tests (`capacity-pools.md` "Load"): the kernels take ids only, so a test that does not care about
 * pools names pool [SOLE_POOL] for every item and gives every period [SOLE_SPLIT] (100 %), which must leave every pre-2.0 vector unchanged.
 */
const val SOLE_POOL: UInt = 1u

val SOLE_SPLIT: Map<UInt, Int> = mapOf(SOLE_POOL to 100)
