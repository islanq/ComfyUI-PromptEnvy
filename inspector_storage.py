import json
import sqlite3
from contextlib import closing


def diagnostics(path, method, data):
    with closing(sqlite3.connect(path, timeout=10)) as db, db:
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("""CREATE TABLE IF NOT EXISTS workflows (
            id TEXT PRIMARY KEY, label TEXT NOT NULL, updated INTEGER NOT NULL)""")
        db.execute("""CREATE TABLE IF NOT EXISTS runs (
            workflow TEXT REFERENCES workflows(id), id TEXT, started INTEGER NOT NULL,
            payload TEXT NOT NULL, PRIMARY KEY (workflow, id))""")
        db.execute("CREATE INDEX IF NOT EXISTS runs_started ON runs(workflow, started DESC)")
        if method == "GET":
            workflow = data.get("workflow")
            if not workflow:
                return {"workflows": [dict(id=key, label=label, count=count)
                    for key, label, count in db.execute("""
                        SELECT w.id, w.label, count(r.id) FROM workflows w
                        LEFT JOIN runs r ON r.workflow=w.id
                        GROUP BY w.id ORDER BY w.updated DESC""")]}
            rows = db.execute("""SELECT payload FROM runs WHERE workflow=?
                ORDER BY started DESC, id DESC LIMIT 100""", (workflow,))
            return {"runs": [json.loads(row[0]) for row in rows]}
        if not isinstance(data, dict):
            raise ValueError("Expected an inspector run")
        workflow, run = data.get("workflow"), data.get("run")
        if not isinstance(workflow, dict) or not isinstance(run, dict):
            raise ValueError("Expected a workflow and run")
        key, label, run_id = workflow.get("id"), workflow.get("label"), run.get("id")
        started = run.get("startedAt")
        if (not isinstance(key, str) or not 0 < len(key) <= 160
                or not isinstance(label, str) or not 0 < len(label) <= 160
                or not isinstance(run_id, str) or not 0 < len(run_id) <= 160
                or type(started) is not int or not 0 <= started < 2**53
                or run.get("state") not in {"Completed", "Failed", "Interrupted"}
                or not isinstance(run.get("nodes"), list)):
            raise ValueError("Invalid inspector record")
        payload = json.dumps(run, ensure_ascii=False, allow_nan=False)
        if len(payload.encode("utf-8")) > 2_000_000:
            raise ValueError("Inspector record is too large")
        db.execute("""INSERT INTO workflows(id,label,updated) VALUES(?,?,?)
            ON CONFLICT(id) DO UPDATE SET
            label=CASE WHEN excluded.label='Workflow' THEN workflows.label ELSE excluded.label END,
            updated=max(workflows.updated,excluded.updated)""", (key, label, started))
        db.execute("""INSERT OR IGNORE INTO runs(workflow,id,started,payload)
            VALUES(?,?,?,?)""", (key, run_id, started, payload))
        return {"saved": True}
