# -*- coding: utf-8 -*-
"""Run under Python 2.7 by ``build.py --protect``, never directly.

Rewrites every ``.py`` file under the given directory (skipping ``vendor/``,
which is a third-party MIT-licensed library we vendor, not our own code to
obfuscate) into a tiny self-decoding stub: compile the real source with
Python 2.7's own ``compile()``, marshal the resulting code object, compress
it, XOR it with a random per-file key, base64 it, and replace the file's
contents with a few lines of boilerplate that decode and ``exec`` that blob
at import time.

This has to run *before* ``build.py``'s existing ``compileall`` step, on the
plain ``.py`` source tree - the stub itself then gets compiled to ``.pyc``
completely normally, so nothing else downstream needs to change. What ends
up shipping in the ``.mtmod`` is the compiled stub; even someone who
successfully decompiles that ``.pyc`` only recovers "decode this blob and
exec it", not the actual application logic.

Explicitly NOT real security, same as every other local-execution
"protector" (PJOrion included): the decode key has to ship
right next to the encoded data for the module to run standalone, so anyone
willing to patch the stub to print the decoded bytes instead of exec'ing
them gets the real source back. The actual, honestly-scoped goal is just to
stop a casual "unzip the .mtmod and read/uncompyle6 the .pyc" attempt from
working, which this does.
"""
import base64
import marshal
import os
import sys
import zlib

_SKIP_DIRS = {"vendor", "__pycache__"}

_STUB_TEMPLATE = """# -*- coding: utf-8 -*-
import base64, marshal, zlib
_k = %(key)r
_b = bytearray(base64.b64decode(%(blob)r))
for _i in range(len(_b)):
    _b[_i] ^= _k[_i %% len(_k)]
exec(marshal.loads(zlib.decompress(bytes(_b))))
"""


def _protect_file(path):
    with open(path, "rb") as fh:
        source = fh.read()
    code = compile(source, os.path.basename(path), "exec")
    raw = marshal.dumps(code)
    compressed = zlib.compress(raw, 9)
    # a tuple of plain ints (not a str/bytearray literal) - indexing it during
    # decode always yields an int to XOR against, avoiding the Python 2
    # str-indexing-returns-a-length-1-string trap a bytes/str key would hit.
    key = tuple(bytearray(os.urandom(32)))
    enc = bytearray(compressed)
    for i in range(len(enc)):
        enc[i] ^= key[i % len(key)]
    blob = base64.b64encode(bytes(enc))
    stub = _STUB_TEMPLATE % {"key": key, "blob": blob}
    with open(path, "wb") as fh:
        fh.write(stub)


def main():
    root = sys.argv[1]
    n = 0
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in _SKIP_DIRS]
        for name in filenames:
            if name.endswith(".py"):
                _protect_file(os.path.join(dirpath, name))
                n += 1
    print("protect_helper: obfuscated {0} file(s) under {1}".format(n, root))


if __name__ == "__main__":
    main()
