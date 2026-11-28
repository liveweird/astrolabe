package ch.nokillswit

import ch.nokillswit.sync.JitterFraction

/** No jitter: every retry exactly at the back-off, for the tests that pin the back-off table itself. */
internal val NO_JITTER: JitterFraction = { _, _ -> 0.0 }
