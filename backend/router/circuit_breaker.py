import time
import threading
import logging
from collections import deque
from datetime import datetime, timezone

log = logging.getLogger("routewise.circuit_breaker")

CLOSED = "closed"
OPEN   = "open"
HALF   = "half"

# Demo "simulate outage" mode. When a tier is listed here, its breaker reports
# OPEN without needing real failures -- every request skips that tier and the
# failover chain exercises itself in front of an audience. In-memory only.
_chaos_tiers: set[str] = set()
_chaos_lock = threading.Lock()

# State transitions are the thing an operator actually needs to see. The
# breaker alone only exposes its current state, which makes "it was down at
# 14:03 and recovered at 14:08" impossible to reconstruct after the fact.
# A bounded in-memory ring is enough here: it is diagnostic data, not billing,
# and it is reset on restart just like the breakers themselves.
_EVENT_LOG: deque = deque(maxlen=200)
_event_lock = threading.Lock()


def _record_event(tier: str, event: str, detail: dict | None = None):
    """Append a circuit/chaos transition. Never raises into the caller."""
    try:
        with _event_lock:
            _EVENT_LOG.append({
                "at": time.time(),
                "tier": tier,
                "event": event,
                "detail": detail or {},
            })
    except Exception:  # pragma: no cover - defensive, logging must not fail
        log.debug("could not record circuit event", exc_info=True)


def get_events(limit: int = 50) -> list[dict]:
    """Most recent circuit events, newest first."""
    limit = max(1, min(int(limit), 200))
    with _event_lock:
        items = list(_EVENT_LOG)[-limit:]
    return [
        {
            **event,
            "at": datetime.fromtimestamp(event["at"], timezone.utc)
            .replace(tzinfo=None)
            .isoformat(),
        }
        for event in reversed(items)
    ]


def clear_events():
    """Test/diagnostic helper: drop the in-memory event ring."""
    with _event_lock:
        _EVENT_LOG.clear()


def reset_all():
    """Return every breaker and the event log to a clean slate.

    Used by tests and by anyone who wants to leave a chaos demo without a
    lingering half-open circuit. Never touches real provider traffic.
    """
    for breaker in _breakers.values():
        breaker.reset()
    clear_events()


def set_chaos(active: bool, tiers: list[str] | None = None):
    """Enable/disable outage simulation. With no tier list, trips every tier
    except 'gemini' so the independent last-resort provider stays up."""
    with _chaos_lock:
        before = set(_chaos_tiers)
        if not active:
            _chaos_tiers.clear()
        elif tiers:
            _chaos_tiers.update(t for t in tiers)
        else:
            _chaos_tiers.update(("cheap", "mid", "frontier"))
        after = set(_chaos_tiers)
    for tier in sorted(after - before):
        _record_event(tier, "chaos_on")
    for tier in sorted(before - after):
        _record_event(tier, "chaos_off")


def get_chaos() -> dict:
    with _chaos_lock:
        return {"active": bool(_chaos_tiers), "tiers": sorted(_chaos_tiers)}


class CircuitBreaker:
    def __init__(self, tier: str = "unknown", failure_threshold: int = 3, cooldown_seconds: int = 60):
        self.tier = tier
        self._failure_threshold = failure_threshold
        self._cooldown_seconds = cooldown_seconds
        self._failures = 0
        self._state = CLOSED
        self._opened_at: float | None = None
        self._lock = threading.Lock()

    @property
    def state(self) -> str:
        with self._lock:
            if self._state == OPEN:
                if time.time() - self._opened_at >= self._cooldown_seconds:
                    self._state = HALF
                    log.info("Circuit HALF-OPEN — trying one request")
                    _record_event(self.tier, "half_open")
            return self._state

    def reset(self):
        """Force a breaker back to CLOSED without touching provider traffic."""
        with self._lock:
            was = self._state
            self._failures = 0
            self._state = CLOSED
            self._opened_at = None
        if was != CLOSED:
            _record_event(self.tier, "reset", {"from": was})

    def record_success(self):
        with self._lock:
            was = self._state
            self._failures = 0
            self._state = CLOSED
            self._opened_at = None
        if was != CLOSED:
            log.info("Circuit CLOSED — provider recovered")
            _record_event(self.tier, "closed", {"from": was})

    def record_failure(self):
        failure_count = 0
        opened = False
        with self._lock:
            self._failures += 1
            if self._state == HALF or self._failures >= self._failure_threshold:
                opened = self._state != OPEN
                self._state = OPEN
                self._opened_at = time.time()
                failure_count = self._failures
        if opened:
            log.warning("Circuit OPEN after %d failures — skipping for %ds",
                        failure_count, self._cooldown_seconds)
            _record_event(
                self.tier,
                "opened",
                {"failures": failure_count, "cooldown_seconds": self._cooldown_seconds},
            )

    def is_open(self) -> bool:
        if self.tier in _chaos_tiers:
            return True
        return self.state == OPEN

    def get_stats(self) -> dict:
        with self._lock:
            now = time.time()
            retry_in = None
            if self._state == OPEN and self._opened_at:
                retry_in = max(0.0, round(self._opened_at + self._cooldown_seconds - now, 1))
            return {
                "state": self._state,
                "failures": self._failures,
                "opened_at": self._opened_at,
                "simulated": self.tier in _chaos_tiers,
                "cooldown_seconds": self._cooldown_seconds,
                "retry_in_seconds": retry_in,
            }


# One circuit breaker per tier — shared across all requests
_breakers: dict[str, CircuitBreaker] = {
    "cheap":    CircuitBreaker("cheap"),
    "mid":      CircuitBreaker("mid"),
    "frontier": CircuitBreaker("frontier"),
    "gemini":   CircuitBreaker("gemini"),
}


def get_breaker(tier: str) -> CircuitBreaker:
    return _breakers.get(tier, CircuitBreaker(tier))


def get_all_stats() -> dict:
    with _chaos_lock:
        return {tier: b.get_stats() for tier, b in _breakers.items()}
