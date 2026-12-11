"""Run the requested frozen unittest with isolated interpreter startup and a completion receipt."""
import json
import pathlib
import runpy
import sys
import unittest

project, target, receipt, mode, *arguments = sys.argv[1:]
sys.path.insert(0, project)
write_receipt = pathlib.Path(receipt).write_text
serialize = json.dumps
if mode == "unittest":
    suite = unittest.defaultTestLoader.loadTestsFromName(target)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    count = result.testsRun
    successful = result.wasSuccessful() and count > 0 and not result.skipped
    write_receipt(serialize({"completed": True, "testsRun": count, "successful": successful}), encoding="utf-8")
    sys.exit(0 if successful else 1)
elif mode == "benchmark":
    sys.argv = [target, *arguments]
    runpy.run_path(target, run_name="__main__")
    write_receipt(serialize({"completed": True}), encoding="utf-8")
else:
    raise ValueError("Unknown witness mode")
