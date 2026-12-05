"""Securely create (or promote) an administrator account.

Usage (from the backend folder, venv active):
    python -m scripts.create_admin --email you@example.com --name "Your Name"
    python -m scripts.create_admin --email existing@example.com --promote

The password is read interactively (never passed on the command line, never logged).
No default admin credentials exist anywhere in this project.
"""
from __future__ import annotations

import argparse
import asyncio
import getpass
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.database import mongo as mongo_db  # noqa: E402
from app.models.enums import Role  # noqa: E402
from app.schemas.auth import validate_password_strength  # noqa: E402
from app.services.auth_service import normalize_email, register_user  # noqa: E402
from app.services.notifications import log_event  # noqa: E402


async def main() -> int:
    parser = argparse.ArgumentParser(description="Create or promote a ContextIQ AI admin")
    parser.add_argument("--email", required=True)
    parser.add_argument("--name", default="Administrator")
    parser.add_argument("--promote", action="store_true",
                        help="Promote an existing user instead of creating a new one")
    args = parser.parse_args()

    db = await mongo_db.connect()
    try:
        email = normalize_email(args.email)
        existing = await db.users.find_one({"email": email})
        if args.promote:
            if not existing:
                print(f"No user with email {email}.")
                return 1
            await db.users.update_one({"_id": existing["_id"]},
                                      {"$set": {"role": "admin"}, "$inc": {"token_version": 1}})
            await log_event(db, "admin.promoted_via_cli", category="admin",
                            user_id=existing["_id"])
            print(f"Promoted {email} to admin.")
            return 0
        if existing:
            print(f"A user with email {email} already exists. Use --promote instead.")
            return 1
        password = getpass.getpass("Admin password: ")
        if password != getpass.getpass("Confirm password: "):
            print("Passwords do not match.")
            return 1
        try:
            validate_password_strength(password)
        except ValueError as exc:
            print(exc)
            return 1
        user = await register_user(db, args.name.strip() or "Administrator", email, password,
                                   role=Role.ADMIN)
        await log_event(db, "admin.created_via_cli", category="admin", user_id=user["_id"])
        print(f"Admin account created for {email}.")
        return 0
    finally:
        await mongo_db.close()


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
