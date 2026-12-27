"""Offline regression tests for versioned office drafts. No candidate code is run."""
import os
import tempfile
import unittest
from pathlib import Path

from office_workspace import apply, digest


class WorkspaceTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.file = self.root / '任务.py'
        self.raw = "print('原稿')\r\n".encode()
        self.file.write_bytes(self.raw)
        self.ref = dict(path=self.file.name, sha256=digest(self.raw))

    def edit(self, old, new):
        return apply(self.root, 'edit_file', dict(self.ref, old_text=old, new_text=new))

    def test_atomic_edit_and_exact_submission(self):
        other = self.root / 'newest.py'
        other.write_text('raise Exception()', encoding='utf8')
        updated = self.edit('原稿', '已核对')
        expected = "print('已核对')\r\n".encode()
        self.assertEqual(self.file.read_bytes(), expected)
        self.assertEqual(updated['sha256'], digest(expected))
        with self.assertRaises(ValueError):
            self.edit('已核对', 'changed')
        with self.assertRaises(ValueError):
            apply(self.root, 'submit_file', self.ref)
        sealed = apply(self.root, 'submit_file', dict(self.ref, sha256=updated['sha256']))
        self.file.write_bytes(b'changed')
        self.assertEqual(sealed['program'].encode(), expected)

    def test_failed_edits_do_not_mutate(self):
        for old, new in [('', 'a'), ("'", 'x'), ('not present', 'x'), ('原稿', '原稿'), (')', '(')]:
            with self.subTest(old=old), self.assertRaises((ValueError, SyntaxError)):
                self.edit(old, new)
            self.assertEqual(self.file.read_bytes(), self.raw)
        self.assertEqual(list(self.root.iterdir()), [self.file])

    def test_forbid_other_roots_and_artifacts(self):
        for name in ['../任务.py', '/workspace/任务.py', 'x/../任务.py', 'x\\任务.py',
                     'C:/任务.py', 'x.py:other.py', 'out.xlsx', 'missing.py']:
            with self.subTest(name=name), self.assertRaises((ValueError, OSError)):
                apply(self.root, 'submit_file', dict(self.ref, path=name))

    def test_link_rejection(self):
        alias = self.root / 'alias.py'
        os.link(self.file, alias)
        with self.assertRaises(ValueError):
            apply(self.root, 'submit_file', dict(self.ref, path=alias.name))
        alias.unlink()
        try:
            alias.symlink_to(self.file)
        except OSError:
            self.skipTest('Host cannot create symlinks')
        with self.assertRaises(ValueError):
            apply(self.root, 'submit_file', dict(self.ref, path=alias.name))


if __name__ == '__main__':
    unittest.main()
