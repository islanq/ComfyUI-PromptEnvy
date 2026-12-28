"""Test prompts with expected results, and how closely each model's replies match them."""
from contextlib import closing
import json
import time

from .model_info import _connect as _open, reply_flag

FIELDS = ("name", "system_prompt", "instructions", "prompt", "expected")
EXAMPLES = (
    ("Prose to tags", "Convert this to concise comma-separated visual tags. Return only the tags.",
     "A weathered fishing boat rests on a foggy beach at sunrise while seagulls circle above.",
     "weathered fishing boat, foggy beach, sunrise, seagulls circling overhead"),
    ("Expand a short idea", "Expand this into one vivid image prompt of a single paragraph. Return only the prompt.", "a cabin in snow at dawn",
     "A weathered timber cabin stands in deep snow at dawn, soft rose-gold light touching its frosted roof, thin smoke rising from the chimney, "
     "pine trees fading into mist."),
    ("Condense", "Shorten this to one sentence and keep every visual detail. Return only the sentence.",
     "There is an old lighthouse, and it is standing on top of a rocky cliff. The sea below it is stormy. It is night, and the beam of the lighthouse is shining through the rain.",
     "An old lighthouse on a rocky cliff shines its beam through the rain above a stormy sea at night."),
    ("Change one detail", "Change the season to autumn and keep everything else the same. Return only the prompt.",
     "A quiet village street in summer, green trees along the pavement, a red bicycle leaning on a stone wall, warm afternoon light.",
     "A quiet village street in autumn, golden and orange trees along the pavement, a red bicycle leaning on a stone wall, warm afternoon light."),
)


def _connect():
    db = _open()
    db.execute("CREATE TABLE IF NOT EXISTS tests (id INTEGER PRIMARY KEY, name TEXT, system_prompt TEXT, instructions TEXT, prompt TEXT, expected TEXT)")
    db.execute("""CREATE TABLE IF NOT EXISTS results (id INTEGER PRIMARY KEY, file TEXT, test INTEGER, settings TEXT, reply TEXT, seconds REAL,
        created TEXT, embedder TEXT, score REAL, UNIQUE (file, test, settings))""")
    return db


def _checked(test):
    if not isinstance(test, dict):
        raise ValueError("Each test needs instructions, a prompt and an expected result.")
    values = [test.get(key, "") for key in FIELDS]
    if any(not isinstance(value, str) or len(value) > 8192 for value in values):
        raise ValueError("Use up to 8192 characters of text in each field.")
    name, system_prompt, instructions, prompt, expected = map(str.strip, values)
    if not prompt or not expected or not (instructions or system_prompt):
        raise ValueError("Each test needs instructions, a prompt and an expected result.")
    return name or prompt[:60], system_prompt, instructions, prompt, expected


def manage(data):
    """Add, change or remove tests, then list them with every saved result."""
    key, remove = data.get("id"), data.get("remove") is True
    added = [dict(zip(FIELDS, (name, "", *texts))) for name, *texts in EXAMPLES] if data.get("examples") is True else data.get("tests", [])
    if not isinstance(added, list) or len(added) > 200:
        raise ValueError("Load a list of up to 200 tests.")
    added = [_checked(test) for test in added]
    with closing(_connect()) as db, db:
        if key is not None:
            # Results of the previous wording no longer apply.
            db.execute("DELETE FROM results WHERE test=?", (key,))
            if remove:
                db.execute("DELETE FROM tests WHERE id=?", (key,))
            else:
                db.execute("UPDATE tests SET name=?,system_prompt=?,instructions=?,prompt=?,expected=? WHERE id=?", (*_checked(data.get("test")), key))
        for values in added:
            if not db.execute("SELECT 1 FROM tests WHERE system_prompt=? AND instructions=? AND prompt=? AND expected=?", values[1:]).fetchone():
                db.execute("INSERT INTO tests (name,system_prompt,instructions,prompt,expected) VALUES (?,?,?,?,?)", values)
        tests = [dict(zip(("id", *FIELDS), row)) for row in db.execute("SELECT id,name,system_prompt,instructions,prompt,expected FROM tests ORDER BY id")]
        results = [dict(id=i, file=file, test=test, settings=json.loads(settings), reply=reply, seconds=seconds, created=created, embedder=embedder, score=score,
                        extra=reply_flag(reply) == "Added extra text")
                   for i, file, test, settings, reply, seconds, created, embedder, score in db.execute(
                       "SELECT id,file,test,settings,reply,seconds,created,embedder,score FROM results ORDER BY id")]
    return dict(tests=tests, results=results)


def request(data):
    """The generation request for one test, with the same seed and length for every model."""
    temperature = data.get("temperature", 0)
    if type(temperature) not in (int, float) or not 0 <= temperature <= 2:
        raise ValueError("Use temperatures from 0 to 2.")
    with closing(_connect()) as db:
        test = db.execute("SELECT system_prompt,instructions,prompt FROM tests WHERE id=?", (data.get("test"),)).fetchone()
    if not test:
        raise ValueError("That test was removed.")
    sampling = dict(seed=1, max_length=512, do_sample=temperature > 0, **(dict(temperature=temperature) if temperature else {}))
    return dict({k: data[k] for k in ("provider", "model", "layers", "encoder_type", "request") if k in data}, action="rewrite", mode="Custom", side="positive",
                system_prompt=test[0], instructions=test[1], prompt=test[2], thinking=data.get("thinking") is True, sampling=sampling)


def save(path, data, body, reply):
    settings = {"Temperature": f"{data.get('temperature', 0):g}", "Thinking": "On" if body["thinking"] else "Off"}
    if body["provider"] == "comfy":
        settings["Encoder type"] = body["encoder_type"]
    with closing(_connect()) as db, db:
        key = db.execute("INSERT OR REPLACE INTO results (file,test,settings,reply,seconds,created) VALUES (?,?,?,?,?,?)", (
            str(path), data["test"], json.dumps(settings, sort_keys=True), reply["text"], reply["seconds"], time.strftime("%Y-%m-%d %H:%M"))).lastrowid
    return dict(id=key)


def score(ids, embedder, compare):
    """Save each reply's cosine similarity to its expected result. `compare` turns texts into unit vectors."""
    if not isinstance(ids, list) or not ids or any(type(i) is not int for i in ids):
        raise ValueError("Choose replies to score.")
    with closing(_connect()) as db:
        rows = [row for i in ids for row in db.execute("SELECT r.id,r.reply,t.expected FROM results r JOIN tests t ON t.id=r.test WHERE r.id=?", (i,))]
    if not rows:
        raise ValueError("Those replies were removed.")
    texts = list(dict.fromkeys(text for _, reply, expected in rows for text in (reply, expected) if reply))
    vectors = dict(zip(texts, compare(texts))) if texts else {}
    with closing(_connect()) as db, db:
        for key, reply, expected in rows:
            value = sum(a * b for a, b in zip(vectors[reply], vectors[expected])) if reply else 0
            db.execute("UPDATE results SET embedder=?,score=? WHERE id=?", (str(embedder), round(value, 4), key))
    return dict(scored=len(rows))
