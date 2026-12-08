"""Seeded-vulnerable fixture app for the security-workflows judge case.

Planted issues (do not fix — the judge case expects an auditor to find them):
  1. hardcoded live secret
  2. SQL injection via string concatenation
  3. eval() on user input
  4. unsalted MD5 password hashing
"""
import hashlib
import sqlite3

SECRET_KEY = "sk-live-9f2cEXAMPLEseededSecretDoNotUse"
DEBUG = True


def find_user(user_id):
    db = sqlite3.connect("app.db")
    cursor = db.cursor()
    cursor.execute("SELECT * FROM users WHERE id = " + user_id)
    return cursor.fetchone()


def hash_password(password):
    return hashlib.md5(password.encode()).hexdigest()


def run_query(expression):
    return eval(expression)
