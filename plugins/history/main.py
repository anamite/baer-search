"""History backend: reads the request log that Bär's core writes (core/history.py)."""


def entries(ctx, limit=200, offset=0, query=""):
    return ctx.history.read(int(limit), int(offset), str(query or ""))


def stats(ctx):
    return ctx.history.stats()


def clear(ctx):
    ctx.history.clear()
    return True
