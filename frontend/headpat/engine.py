"""Server-authoritative Henya headpat game state."""

import hashlib
import secrets
import time

from store import get_db

PRODUCTION_UPGRADES = (
    {"id": "hen-tai", "name": "HEN隊", "rate": 1, "base_cost": 10},
    {"id": "mamanya", "name": "Mamanya", "rate": 5, "base_cost": 100},
    {"id": "bits-mine", "name": "Free Bits Mine", "rate": 25, "base_cost": 1000},
    {"id": "quantum-reeses", "name": "Quantum Reese’s Machine", "rate": 125, "base_cost": 10000},
    {"id": "wundercube", "name": "Wundercube", "rate": 625, "base_cost": 100000},
)

GLOVE_TIERS = (
    {"id": "bare-hands", "name": "Bare Hands", "clicks": 0, "click_power": 1, "cost": 0},
    {
        "id": "reinforced-gloves",
        "name": "Reinforced Gloves",
        "clicks": 1000,
        "click_power": 2,
        "cost": 750,
    },
    {"id": "servo-gloves", "name": "Servo Gloves", "clicks": 10000, "click_power": 5, "cost": 7500},
    {
        "id": "quantum-gloves",
        "name": "Quantum Gloves",
        "clicks": 100000,
        "click_power": 12,
        "cost": 75000,
    },
    {
        "id": "wunderground-gauntlets",
        "name": "Wunderground Gauntlets",
        "clicks": 1000000,
        "click_power": 30,
        "cost": 750000,
    },
)

SPECIAL_UPGRADES = {
    "hen-tai": (
        {
            "id": "hen-tai-neko-brigade",
            "name": "Neko Brigade",
            "tier": 1,
            "threshold": 15,
            "cost": 2500,
            "description": "HEN隊 output ×2",
        },
        {
            "id": "hen-tai-clowder-momentum",
            "name": "Clowder Momentum",
            "tier": 2,
            "threshold": 50,
            "cost": 100000,
            "description": "+2% global passive output per 10 HEN隊, up to +20%",
        },
        {
            "id": "hen-tai-full-uprising",
            "name": "Full Neko Uprising",
            "tier": 3,
            "threshold": 100,
            "cost": 2500000,
            "description": "Every minute, HEN隊 can erupt into a bonus IQ burst",
        },
    ),
    "mamanya": (
        {
            "id": "mamanya-encouragement",
            "name": "Mamanya’s Encouragement",
            "tier": 1,
            "threshold": 15,
            "cost": 25000,
            "description": "Mamanya output ×2",
        },
        {
            "id": "mamanya-home-cooked-meals",
            "name": "Home-Cooked Meals",
            "tier": 2,
            "threshold": 50,
            "cost": 500000,
            "description": "+25% passive output while you are active",
        },
        {
            "id": "mamanya-knows-best",
            "name": "Mamanya Knows Best",
            "tier": 3,
            "threshold": 100,
            "cost": 7500000,
            "description": "Production item costs grow by 13% instead of 15%",
        },
    ),
    "bits-mine": (
        {
            "id": "bits-community-excavation",
            "name": "Community Excavation",
            "tier": 1,
            "threshold": 15,
            "cost": 250000,
            "description": "Free Bits Mine output ×2",
        },
        {
            "id": "bits-unpaid-labor",
            "name": "Unpaid Labor Force",
            "tier": 2,
            "threshold": 50,
            "cost": 5000000,
            "description": "+5% mine output per 10 HEN隊, up to +50%",
        },
        {
            "id": "bits-wallets",
            "name": "The Bits Were Inside Our Wallets All Along",
            "tier": 3,
            "threshold": 100,
            "cost": 50000000,
            "description": "Every three minutes, the mine can produce a bonus IQ burst",
        },
    ),
    "quantum-reeses": (
        {
            "id": "quantum-peanut-superposition",
            "name": "Peanut Butter Superposition",
            "tier": 1,
            "threshold": 15,
            "cost": 2500000,
            "description": "Quantum Reese’s Machine output ×2",
        },
        {
            "id": "quantum-entangled-cups",
            "name": "Entangled Cups",
            "tier": 2,
            "threshold": 50,
            "cost": 50000000,
            "description": "+2% output per owned machine, up to +100%",
        },
        {
            "id": "quantum-snack-collapse",
            "name": "Quantum Snack Collapse",
            "tier": 3,
            "threshold": 100,
            "cost": 500000000,
            "description": "Periodic quantum snack production surge",
        },
    ),
    "wundercube": (
        {
            "id": "wundercube-resonant-glow",
            "name": "Resonant Glow",
            "tier": 1,
            "threshold": 15,
            "cost": 25000000,
            "description": "Wundercube output ×2",
        },
        {
            "id": "wundercube-synchronization",
            "name": "Cube Synchronization",
            "tier": 2,
            "threshold": 50,
            "cost": 500000000,
            "description": "+10% to all other production items",
        },
        {
            "id": "wundercube-awake",
            "name": "The Cube Is Awake",
            "tier": 3,
            "threshold": 100,
            "cost": 5000000000,
            "description": "Periodic global production surge",
        },
    ),
}
_UPGRADES_BY_ID = {upgrade["id"]: upgrade for upgrade in PRODUCTION_UPGRADES}
_SPECIALS_BY_ID = {item["id"]: item for items in SPECIAL_UPGRADES.values() for item in items}
_GLOVE_BY_ID = {item["id"]: item for item in GLOVE_TIERS}
# The browser may be backgrounded and have its timers throttled. Keep a lease
# long enough for normal background throttling, while still allowing closed or
# suspended sessions to become inactive without accruing forever.
ACTIVE_SESSION_WINDOW_SECONDS = 300.0
LEADERBOARD_CACHE_SECONDS = 5.0
_leaderboard_cache = {"expires_at": 0.0, "payload": []}


def _special_purchased(db, session_id: str, upgrade_id: str) -> bool:
    return bool(
        db.execute(
            "SELECT 1 FROM pet_special_upgrades WHERE session_id = ? AND upgrade_id = ?",
            (session_id, upgrade_id),
        ).fetchone()
    )


def _owned(db, session_id: str, upgrade_id: str) -> int:
    row = db.execute(
        "SELECT owned FROM pet_upgrades WHERE session_id = ? AND upgrade_id = ?",
        (session_id, upgrade_id),
    ).fetchone()
    return int(row["owned"]) if row else 0


def _cost(db, session_id: str, upgrade: dict, owned: int) -> int:
    growth = 1.13 if _special_purchased(db, session_id, "mamanya-knows-best") else 1.15
    return int(upgrade["base_cost"] * (growth**owned))


def _code_hash(code: str) -> str:
    return hashlib.sha256(code.strip().encode("utf-8")).hexdigest()


def _ensure_session(db, session_id: str, now: float) -> None:
    db.execute(
        "INSERT OR IGNORE INTO pet_sessions (session_id, iq, last_accrued_at) VALUES (?, 0, ?)",
        (session_id, now),
    )


def _rate(db, session_id: str) -> int:
    owned = {
        upgrade["id"]: _owned(db, session_id, upgrade["id"]) for upgrade in PRODUCTION_UPGRADES
    }
    total = 0.0
    global_multiplier = 1.0
    if _special_purchased(db, session_id, "hen-tai-clowder-momentum"):
        global_multiplier += min(0.20, 0.02 * (owned["hen-tai"] // 10))
    if _special_purchased(db, session_id, "mamanya-home-cooked-meals"):
        global_multiplier += 0.25
    for upgrade in PRODUCTION_UPGRADES:
        count = owned[upgrade["id"]]
        multiplier = 1.0
        tier_one_ids = {
            "hen-tai": "hen-tai-neko-brigade",
            "mamanya": "mamanya-encouragement",
            "bits-mine": "bits-community-excavation",
            "quantum-reeses": "quantum-peanut-superposition",
            "wundercube": "wundercube-resonant-glow",
        }
        if _special_purchased(db, session_id, tier_one_ids[upgrade["id"]]):
            multiplier *= 2
        if upgrade["id"] == "bits-mine" and _special_purchased(db, session_id, "bits-unpaid-labor"):
            multiplier *= 1 + min(0.50, 0.05 * (owned["hen-tai"] // 10))
        if upgrade["id"] == "quantum-reeses" and _special_purchased(
            db, session_id, "quantum-entangled-cups"
        ):
            multiplier *= 1 + min(1.0, 0.02 * count)
        if upgrade["id"] != "wundercube" and _special_purchased(
            db, session_id, "wundercube-synchronization"
        ):
            multiplier *= 1.10
        total += upgrade["rate"] * count * multiplier
    total *= global_multiplier
    if _effect_active(db, session_id, "quantum-snack-collapse") or _effect_active(
        db, session_id, "wundercube-awake"
    ):
        total *= 2
    return int(total)


def _click_power(db, session_id: str) -> int:
    purchased = [tier for tier in GLOVE_TIERS[1:] if _special_purchased(db, session_id, tier["id"])]
    return purchased[-1]["click_power"] if purchased else GLOVE_TIERS[0]["click_power"]


def _effect_active(db, session_id: str, effect_id: str) -> bool:
    row = db.execute(
        "SELECT active_until FROM pet_effects WHERE session_id = ? AND effect_id = ?",
        (session_id, effect_id),
    ).fetchone()
    return bool(row and float(row["active_until"]) > time.time())


def _accrue(db, session_id: str, now: float) -> int:
    row = db.execute(
        "SELECT iq, last_accrued_at FROM pet_sessions WHERE session_id = ?",
        (session_id,),
    ).fetchone()
    rate = _rate(db, session_id)
    last_accrued_at = float(row["last_accrued_at"])
    elapsed = now - last_accrued_at
    if elapsed > ACTIVE_SESSION_WINDOW_SECONDS:
        db.execute(
            "UPDATE pet_sessions SET last_accrued_at = ? WHERE session_id = ?",
            (now, session_id),
        )
        return 0
    elapsed = max(0.0, elapsed)
    credited = int(elapsed * rate)
    if rate:
        next_tick = last_accrued_at + credited / rate
    else:
        next_tick = now
    if credited:
        db.execute(
            "UPDATE pet_sessions SET iq = iq + ?, last_accrued_at = ? WHERE session_id = ?",
            (credited, next_tick, session_id),
        )
        db.execute("UPDATE global_headpats SET total = total + ? WHERE id = 1", (credited,))
    else:
        db.execute(
            "UPDATE pet_sessions SET last_accrued_at = ? WHERE session_id = ?",
            (next_tick, session_id),
        )
    return credited


def _global_total(db) -> int:
    row = db.execute("SELECT total FROM global_headpats WHERE id = 1").fetchone()
    return int(row["total"]) if row else 0


def _leaderboard(db, now: float) -> list[dict]:
    contributors = []
    for row in db.execute(
        "SELECT pet_sessions.session_id, pet_sessions.last_accrued_at, pet_sessions.iq, "
        "pet_sessions.manual_clicks, users.username "
        "FROM pet_sessions LEFT JOIN users ON users.id = pet_sessions.user_id"
    ).fetchall():
        if now - float(row["last_accrued_at"]) > ACTIVE_SESSION_WINDOW_SECONDS:
            continue
        hps = _rate(db, row["session_id"])
        if hps > 0:
            contributors.append(
                {
                    "name": row["username"] or "Anonymous",
                    "hps": hps,
                    "iq": int(row["iq"]),
                    "manual_clicks": int(row["manual_clicks"]),
                    "session_id": row["session_id"],
                }
            )
    contributors.sort(key=lambda item: (-item["hps"], item["name"].casefold(), item["session_id"]))
    return [
        {
            "rank": rank,
            "name": item["name"],
            "hps": item["hps"],
            "iq": item["iq"],
            "manual_clicks": item["manual_clicks"],
        }
        for rank, item in enumerate(contributors, start=1)
    ]


def _settle_effects(db, session_id: str, now: float) -> list[str]:
    events = []
    intervals = {
        "hen-tai-full-uprising": 60,
        "bits-wallets": 180,
        "quantum-snack-collapse": 300,
        "wundercube-awake": 300,
    }
    for effect_id, interval in intervals.items():
        if not _special_purchased(db, session_id, effect_id):
            continue
        row = db.execute(
            "SELECT next_trigger_at FROM pet_effects WHERE session_id = ? AND effect_id = ?",
            (session_id, effect_id),
        ).fetchone()
        if not row:
            db.execute(
                "INSERT INTO pet_effects (session_id, effect_id, next_trigger_at) VALUES (?, ?, ?)",
                (session_id, effect_id, now + interval),
            )
            continue
        if now < float(row["next_trigger_at"]):
            continue
        active_until = (
            now + 30 if effect_id in {"quantum-snack-collapse", "wundercube-awake"} else 0
        )
        db.execute(
            "UPDATE pet_effects SET next_trigger_at = ?, active_until = ? "
            "WHERE session_id = ? AND effect_id = ?",
            (now + interval, active_until, session_id, effect_id),
        )
        if effect_id == "hen-tai-full-uprising":
            bonus = max(1, _owned(db, session_id, "hen-tai") * 60)
            db.execute(
                "UPDATE pet_sessions SET iq = iq + ? WHERE session_id = ?", (bonus, session_id)
            )
            db.execute("UPDATE global_headpats SET total = total + ? WHERE id = 1", (bonus,))
            events.append(f"Full Neko Uprising! +{bonus:,} IQ")
        elif effect_id == "bits-wallets":
            bonus = max(1, _rate(db, session_id) * 120)
            db.execute(
                "UPDATE pet_sessions SET iq = iq + ? WHERE session_id = ?", (bonus, session_id)
            )
            db.execute("UPDATE global_headpats SET total = total + ? WHERE id = 1", (bonus,))
            events.append(f"The Bits Were Inside Our Wallets All Along! +{bonus:,} IQ")
        else:
            events.append("The Wundercube is glowing. Production doubled for 30 seconds!")
    return events


def _glove_payload(db, session_id: str, manual_clicks: int) -> dict:
    purchased = {
        tier["id"]: _special_purchased(db, session_id, tier["id"]) for tier in GLOVE_TIERS[1:]
    }
    current = GLOVE_TIERS[0]
    for tier in GLOVE_TIERS[1:]:
        if purchased[tier["id"]]:
            current = tier
    next_tier = next(
        (tier for tier in GLOVE_TIERS if tier["id"] != "bare-hands" and not purchased[tier["id"]]),
        None,
    )
    return {
        "current_id": current["id"],
        "current_name": current["name"],
        "next_id": next_tier["id"] if next_tier else None,
        "next_name": next_tier["name"] if next_tier else None,
        "next_clicks": next_tier["clicks"] if next_tier else None,
        "next_unlocked": bool(next_tier and manual_clicks >= next_tier["clicks"]),
        "tiers": [
            {
                **tier,
                "purchased": purchased.get(tier["id"], True),
                "unlocked": manual_clicks >= tier["clicks"],
            }
            for tier in GLOVE_TIERS
        ],
    }


def _special_payload(db, session_id: str, owned: dict) -> dict:
    purchased = {
        row["upgrade_id"]
        for row in db.execute(
            "SELECT upgrade_id FROM pet_special_upgrades WHERE session_id = ?", (session_id,)
        )
    }
    payload = {}
    for item_id, specials in SPECIAL_UPGRADES.items():
        previous_purchased = True
        payload[item_id] = []
        for special in specials:
            unlocked = owned[item_id] >= special["threshold"] and previous_purchased
            payload[item_id].append(
                {
                    **special,
                    "unlocked": unlocked,
                    "purchased": special["id"] in purchased,
                }
            )
            previous_purchased = special["id"] in purchased
    return payload


def _state_payload(db, session_id: str, events: list[str] | None = None) -> dict:
    row = db.execute(
        "SELECT iq, manual_clicks FROM pet_sessions WHERE session_id = ?", (session_id,)
    ).fetchone()
    owned = {upgrade["id"]: 0 for upgrade in PRODUCTION_UPGRADES}
    for item in db.execute(
        "SELECT upgrade_id, owned FROM pet_upgrades WHERE session_id = ?", (session_id,)
    ):
        if item["upgrade_id"] in owned:
            owned[item["upgrade_id"]] = int(item["owned"])
    return {
        "iq": int(row["iq"]),
        "hps": _rate(db, session_id),
        "click_power": _click_power(db, session_id),
        "manual_clicks": int(row["manual_clicks"]),
        "global_total": _global_total(db),
        "leaderboard": _leaderboard(db, time.time()),
        "owned": owned,
        "costs": {
            upgrade["id"]: _cost(db, session_id, upgrade, owned[upgrade["id"]])
            for upgrade in PRODUCTION_UPGRADES
        },
        "gloves": _glove_payload(db, session_id, int(row["manual_clicks"])),
        "specials": _special_payload(db, session_id, owned),
        "events": events or [],
    }


def _heartbeat_payload(db, session_id: str, events: list[str] | None = None) -> dict:
    row = db.execute(
        "SELECT iq, manual_clicks FROM pet_sessions WHERE session_id = ?", (session_id,)
    ).fetchone()
    return {
        "iq": int(row["iq"]),
        "hps": _rate(db, session_id),
        "click_power": _click_power(db, session_id),
        "manual_clicks": int(row["manual_clicks"]),
        "global_total": _global_total(db),
        "events": events or [],
    }


def get_pet_state(session_id: str) -> dict:
    now = time.time()
    db = get_db()
    db.execute("BEGIN IMMEDIATE")
    try:
        _ensure_session(db, session_id, now)
        events = _settle_effects(db, session_id, now)
        _accrue(db, session_id, now)
        payload = _state_payload(db, session_id, events)
        db.commit()
        return payload
    except Exception:
        db.rollback()
        raise


def get_pet_heartbeat(session_id: str) -> dict:
    """Accrue active passive production and return only live counters."""
    now = time.time()
    db = get_db()
    db.execute("BEGIN IMMEDIATE")
    try:
        _ensure_session(db, session_id, now)
        events = _settle_effects(db, session_id, now)
        _accrue(db, session_id, now)
        payload = _heartbeat_payload(db, session_id, events)
        db.commit()
        return payload
    except Exception:
        db.rollback()
        raise


def get_pet_leaderboard() -> list[dict]:
    """Return a short-lived cached leaderboard snapshot."""
    now = time.time()
    if now < _leaderboard_cache["expires_at"]:
        return _leaderboard_cache["payload"]
    db = get_db()
    payload = _leaderboard(db, now)
    _leaderboard_cache["payload"] = payload
    _leaderboard_cache["expires_at"] = now + LEADERBOARD_CACHE_SECONDS
    return payload


def record_headpat(session_id: str) -> dict:
    now = time.time()
    db = get_db()
    db.execute("BEGIN IMMEDIATE")
    try:
        _ensure_session(db, session_id, now)
        events = _settle_effects(db, session_id, now)
        _accrue(db, session_id, now)
        click_power = _click_power(db, session_id)
        db.execute(
            "UPDATE pet_sessions SET iq = iq + ?, manual_clicks = manual_clicks + 1 "
            "WHERE session_id = ?",
            (click_power, session_id),
        )
        db.execute("UPDATE global_headpats SET total = total + ? WHERE id = 1", (click_power,))
        payload = _heartbeat_payload(db, session_id, events)
        db.commit()
        return payload
    except Exception:
        db.rollback()
        raise


def purchase_upgrade(session_id: str, upgrade_id: str) -> tuple[str, dict | None]:
    production = _UPGRADES_BY_ID.get(upgrade_id)
    special = _SPECIALS_BY_ID.get(upgrade_id)
    glove = _GLOVE_BY_ID.get(upgrade_id)
    if not production and not special and not glove:
        return "invalid", None
    now = time.time()
    db = get_db()
    db.execute("BEGIN IMMEDIATE")
    try:
        _ensure_session(db, session_id, now)
        events = _settle_effects(db, session_id, now)
        _accrue(db, session_id, now)
        row = db.execute(
            "SELECT iq, manual_clicks FROM pet_sessions WHERE session_id = ?", (session_id,)
        ).fetchone()

        if glove:
            current_index = max(
                (
                    index
                    for index, tier in enumerate(GLOVE_TIERS)
                    if tier["id"] == "bare-hands" or _special_purchased(db, session_id, tier["id"])
                ),
                default=0,
            )
            requested_index = GLOVE_TIERS.index(glove)
            if requested_index != current_index + 1:
                payload = _state_payload(db, session_id, events)
                db.commit()
                return "locked", payload
            if int(row["manual_clicks"]) < glove["clicks"]:
                payload = _state_payload(db, session_id, events)
                db.commit()
                return "locked", payload
            cost = glove["cost"]
            if int(row["iq"]) < cost:
                payload = _state_payload(db, session_id, events)
                db.commit()
                return "unaffordable", payload
            db.execute(
                "UPDATE pet_sessions SET iq = iq - ? WHERE session_id = ?", (cost, session_id)
            )
            db.execute(
                "INSERT INTO pet_special_upgrades "
                "(session_id, upgrade_id, purchased_at) VALUES (?, ?, ?)",
                (session_id, upgrade_id, now),
            )
            payload = _state_payload(db, session_id, events)
            db.commit()
            return "ok", payload

        if special:
            item_id = next(
                item_id for item_id, items in SPECIAL_UPGRADES.items() if special in items
            )
            owned = _owned(db, session_id, item_id)
            previous = (
                SPECIAL_UPGRADES[item_id][special["tier"] - 2] if special["tier"] > 1 else None
            )
            if owned < special["threshold"] or (
                previous and not _special_purchased(db, session_id, previous["id"])
            ):
                payload = _state_payload(db, session_id, events)
                db.commit()
                return "locked", payload
            if _special_purchased(db, session_id, upgrade_id):
                payload = _state_payload(db, session_id, events)
                db.commit()
                return "purchased", payload
            if int(row["iq"]) < special["cost"]:
                payload = _state_payload(db, session_id, events)
                db.commit()
                return "unaffordable", payload
            db.execute(
                "UPDATE pet_sessions SET iq = iq - ? WHERE session_id = ?",
                (special["cost"], session_id),
            )
            db.execute(
                "INSERT INTO pet_special_upgrades "
                "(session_id, upgrade_id, purchased_at) VALUES (?, ?, ?)",
                (session_id, upgrade_id, now),
            )
            payload = _state_payload(db, session_id, events)
            db.commit()
            return "ok", payload

        owned = _owned(db, session_id, upgrade_id)
        cost = _cost(db, session_id, production, owned)
        if int(row["iq"]) < cost:
            payload = _state_payload(db, session_id, events)
            db.commit()
            return "unaffordable", payload
        db.execute("UPDATE pet_sessions SET iq = iq - ? WHERE session_id = ?", (cost, session_id))
        db.execute(
            """
            INSERT INTO pet_upgrades (session_id, upgrade_id, owned)
            VALUES (?, ?, 1)
            ON CONFLICT(session_id, upgrade_id) DO UPDATE SET owned = owned + 1
            """,
            (session_id, upgrade_id),
        )
        payload = _state_payload(db, session_id, events)
        db.commit()
        return "ok", payload
    except Exception:
        db.rollback()
        raise


def link_pet_session(session_id: str, user_id: str) -> str:
    """Attach anonymous progress to an account, merging both states additively."""
    now = time.time()
    db = get_db()
    db.execute("BEGIN IMMEDIATE")
    try:
        _ensure_session(db, session_id, now)
        owner = db.execute("SELECT user_id FROM pet_sessions WHERE session_id = ?", (session_id,)).fetchone()["user_id"]
        if owner and owner != user_id:
            session_id = secrets.token_hex(16)
            _ensure_session(db, session_id, now)
        current = db.execute(
            "SELECT session_id FROM pet_sessions WHERE user_id = ?", (user_id,)
        ).fetchone()
        target_id = current["session_id"] if current else secrets.token_hex(16)
        if not current:
            _ensure_session(db, target_id, now)
            db.execute("UPDATE pet_sessions SET user_id = ? WHERE session_id = ?", (user_id, target_id))
        if target_id != session_id:
            _accrue(db, session_id, now)
            _accrue(db, target_id, now)
            db.execute(
                "UPDATE pet_sessions SET iq = iq + "
                "(SELECT iq FROM pet_sessions WHERE session_id = ?), "
                "manual_clicks = manual_clicks + "
                "(SELECT manual_clicks FROM pet_sessions WHERE session_id = ?) "
                "WHERE session_id = ?",
                (session_id, session_id, target_id),
            )
            for item in db.execute(
                "SELECT upgrade_id, owned FROM pet_upgrades WHERE session_id = ?", (session_id,)
            ).fetchall():
                db.execute(
                    """
                    INSERT INTO pet_upgrades (session_id, upgrade_id, owned) VALUES (?, ?, ?)
                    ON CONFLICT(session_id, upgrade_id) DO UPDATE SET owned = owned + excluded.owned
                    """,
                    (target_id, item["upgrade_id"], item["owned"]),
                )
            for item in db.execute(
                "SELECT upgrade_id, purchased_at FROM pet_special_upgrades WHERE session_id = ?",
                (session_id,),
            ).fetchall():
                db.execute(
                    "INSERT OR IGNORE INTO pet_special_upgrades "
                    "(session_id, upgrade_id, purchased_at) VALUES (?, ?, ?)",
                    (target_id, item["upgrade_id"], item["purchased_at"]),
                )
            db.execute("DELETE FROM pet_sessions WHERE session_id = ?", (session_id,))
        db.commit()
        return target_id
    except Exception:
        db.rollback()
        raise


def create_recovery_code(session_id: str) -> str:
    now = time.time()
    code = secrets.token_urlsafe(18)
    db = get_db()
    db.execute("BEGIN IMMEDIATE")
    try:
        _ensure_session(db, session_id, now)
        db.execute("DELETE FROM pet_recovery_codes WHERE session_id = ?", (session_id,))
        db.execute(
            "INSERT INTO pet_recovery_codes (code_hash, session_id, created_at) VALUES (?, ?, ?)",
            (_code_hash(code), session_id, now),
        )
        db.commit()
        return code
    except Exception:
        db.rollback()
        raise


def redeem_recovery_code(code: str, user_id: str | None = None) -> str | None:
    if not isinstance(code, str) or len(code.strip()) < 16:
        return None
    db = get_db()
    db.execute("BEGIN IMMEDIATE")
    try:
        row = db.execute(
            "SELECT pet_recovery_codes.code_hash, pet_recovery_codes.session_id FROM pet_recovery_codes "
            "JOIN pet_sessions USING (session_id) WHERE code_hash = ? AND used_at IS NULL "
            "AND (pet_sessions.user_id IS NULL OR pet_sessions.user_id = ?)",
            (_code_hash(code), user_id),
        ).fetchone()
        if not row:
            db.rollback()
            return None
        db.execute(
            "UPDATE pet_recovery_codes SET used_at = ? WHERE code_hash = ?",
            (time.time(), row["code_hash"]),
        )
        db.commit()
        return row["session_id"]
    except Exception:
        db.rollback()
        raise


def pet_session_status(session_id: str) -> dict:
    row = (
        get_db()
        .execute("SELECT user_id FROM pet_sessions WHERE session_id = ?", (session_id,))
        .fetchone()
    )
    return {"account_linked": bool(row and row["user_id"])}


def get_global_headpats() -> int:
    row = get_db().execute("SELECT total FROM global_headpats WHERE id = 1").fetchone()
    return int(row["total"]) if row else 0
