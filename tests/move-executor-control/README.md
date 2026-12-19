# Bounded executor attempts

Run with Alula 0.34.1 from the repository root.

    alula test tests/move-executor-control

The human confirmation opens worker-1. Timeout enters RetryDecision.
The fork allows a second attempt and stops after the second timeout.
The other case verifies that worker-1's late response leaves worker-2
open and only worker-2 can finish the move.

Change the fork condition from retries == 1 to retries <= 2 to check
test sensitivity. bounded-stop fails because worker-3 opens.
