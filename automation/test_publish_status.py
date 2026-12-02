"""Tests for the website poller's done-vs-needs-input decision.

Run:  python -m unittest automation/test_publish_status.py   (from the website folder)

Uses throwaway git repos (a bare "origin" + a clone) so git_publish_evidence is
exercised against real commits/pushes, not mocked output.
"""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import poll_and_publish_website as poller


def git(cwd, *args):
    subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True)


class PublishStatusTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        origin, work = root / "origin.git", root / "work"
        git(root, "init", "--bare", "-b", "main", str(origin))
        git(root, "clone", str(origin), str(work))
        git(work, "config", "user.email", "t@example.com")
        git(work, "config", "user.name", "t")
        git(work, "checkout", "-b", "master")
        (work / "a.txt").write_text("1")
        git(work, "add", ".")
        git(work, "commit", "-m", "base")
        git(work, "push", "origin", "master:main")
        git(work, "fetch", "origin")
        self.work = work
        self._old_root = poller.PROJECT_ROOT
        poller.PROJECT_ROOT = work
        self.before = poller.git_head()

    def tearDown(self):
        poller.PROJECT_ROOT = self._old_root
        self.tmp.cleanup()

    def commit(self):
        (self.work / "article.html").write_text("new")
        git(self.work, "add", ".")
        git(self.work, "commit", "-m", "article")

    def classify(self, is_error=False):
        committed, pushed, _ = poller.git_publish_evidence(self.before)
        return poller.classify_run(is_error, committed, pushed)[0]

    def test_success_report_goes_to_done(self):
        # Committed + pushed; the agent's wording is irrelevant (and may even
        # mention a question about another file).
        self.commit()
        git(self.work, "push", "origin", "master:main")
        self.assertEqual(self.classify(), "success")

    def test_question_goes_to_needs_input(self):
        # Agent stopped to ask something: no commit was made.
        self.assertEqual(self.classify(), "flagged")

    def test_failed_push_goes_to_needs_input(self):
        self.commit()  # committed locally, never pushed
        self.assertEqual(self.classify(), "flagged")

    def test_pushed_run_that_asks_a_question_needs_input_with_reason(self):
        self.commit()
        git(self.work, "push", "origin", "master:main")
        committed, pushed, _ = poller.git_publish_evidence(self.before)
        text = ("The article is live at https://thebutlerrealty.com/community-news/x. "
                "Should I also publish the spending-cap article?")
        status, needs_input, reason = poller.decide_run(False, committed, pushed, text)
        self.assertEqual(status, "success")  # it did publish
        self.assertTrue(needs_input)
        self.assertIn("Should I also publish the spending-cap article?", reason)

    def test_pushed_run_that_offers_options_needs_input(self):
        self.commit()
        git(self.work, "push", "origin", "master:main")
        committed, pushed, _ = poller.git_publish_evidence(self.before)
        text = "Published. One thing needs your call: the second article is unpublished."
        _, needs_input, reason = poller.decide_run(False, committed, pushed, text)
        self.assertTrue(needs_input)
        self.assertIn("needs your call", reason)

    def test_clean_success_report_stays_done(self):
        self.commit()
        git(self.work, "push", "origin", "master:main")
        committed, pushed, _ = poller.git_publish_evidence(self.before)
        text = ("The article is live. It was committed as `fc48173` and pushed to `main`. "
                "Files changed: the new page, the index card, sitemap.xml and llms.txt.")
        self.assertEqual(poller.decide_run(False, committed, pushed, text)[:2], ("success", False))

    def test_errored_run_goes_to_needs_input(self):
        self.commit()
        git(self.work, "push", "origin", "master:main")
        self.assertEqual(self.classify(is_error=True), "error")


class SyncWithGithubTests(unittest.TestCase):
    """sync_with_github against a second clone standing in for the social
    automation that commits straight to GitHub's main."""

    commit = PublishStatusTests.commit
    tearDown = PublishStatusTests.tearDown

    def setUp(self):
        PublishStatusTests.setUp(self)
        root = self.work.parent
        self.other = root / "other"
        git(root, "clone", str(root / "origin.git"), str(self.other))
        git(self.other, "config", "user.email", "o@example.com")
        git(self.other, "config", "user.name", "o")
        # Same setting as Brian's machine, plus a dirty tracked file: a plain
        # `git pull` refuses to run in this state.
        git(self.work, "config", "pull.rebase", "true")
        (self.work / "a.txt").write_text("local edit")
        self._old_log = poller.log
        self.logged = []
        poller.log = self.logged.append
        self.addCleanup(setattr, poller, "log", self._old_log)

    def remote_commit(self, name, text):
        (self.other / name).write_text(text)
        git(self.other, "add", ".")
        git(self.other, "commit", "-m", f"remote {name}")
        git(self.other, "push", "origin", "HEAD:main")

    def test_pulls_remote_commit_so_the_publish_push_succeeds(self):
        self.remote_commit("graphic.png", "g")
        self.assertTrue(poller.sync_with_github())
        self.before = poller.git_head()
        self.assertEqual(self.classify(), "flagged")  # the pull is not a publish
        self.commit_article_only()
        git(self.work, "push", "origin", "master:main")
        self.assertEqual(self.classify(), "success")
        self.assertEqual((self.work / "a.txt").read_text(), "local edit")

    def test_merges_when_an_earlier_commit_was_never_pushed(self):
        self.commit_article_only()
        self.remote_commit("graphic.png", "g")
        self.assertTrue(poller.sync_with_github())
        git(self.work, "push", "origin", "master:main")
        self.assertEqual(poller.count_unpushed_commits(), 0)

    def test_conflict_is_backed_out(self):
        self.commit_article_only()
        self.remote_commit("article.html", "different")
        head = poller.git_head()
        self.assertFalse(poller.sync_with_github())
        self.assertEqual(poller.git_head(), head)
        self.assertEqual((self.work / "article.html").read_text(), "new")
        self.assertFalse((self.work / ".git" / "MERGE_HEAD").exists())
        self.assertEqual((self.work / "a.txt").read_text(), "local edit")

    def test_remote_change_to_a_locally_edited_file_leaves_the_edit(self):
        self.remote_commit("a.txt", "remote edit")
        self.assertFalse(poller.sync_with_github())
        self.assertEqual((self.work / "a.txt").read_text(), "local edit")

    def test_other_branch_is_left_alone(self):
        git(self.work, "checkout", "-b", "draft")
        self.remote_commit("graphic.png", "g")
        self.assertFalse(poller.sync_with_github())
        self.assertFalse((self.work / "graphic.png").exists())

    def commit_article_only(self):
        (self.work / "article.html").write_text("new")
        git(self.work, "add", "article.html")
        git(self.work, "commit", "-m", "article")

    classify = PublishStatusTests.classify


class FailureHandlingTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        queue = Path(tmp.name)
        (queue / ".guidance").mkdir()
        self.patch("CONTENT_QUEUE", queue)
        self.patch("STATE_FILE", queue / ".processed.json")
        self.patch("GUIDANCE_DIR", queue / ".guidance")
        self.patch("log", lambda message: None)
        self.patch("sync_with_github", lambda: True)
        self.patch("MIN_FILE_AGE_SECONDS", -1)
        self.article = queue / "article.md"
        self.article.write_text("x")

    def patch(self, name, value):
        self.addCleanup(setattr, poller, name, getattr(poller, name))
        setattr(poller, name, value)

    def test_damaged_history_publishes_nothing(self):
        notices, published = [], []
        self.patch("notify_summary", notices.extend)
        self.patch("publish_one", published.append)
        for damaged in ("{not json", "[]", "{}"):
            poller.STATE_FILE.write_text(damaged)
            self.assertEqual(poller.main(), 1)
            self.assertEqual(poller.STATE_FILE.read_text(), damaged)
        self.assertEqual(published, [])
        self.assertEqual(len(notices), 3)

    def test_history_round_trips(self):
        state = {"processed": {"article.md": {"status": "success"}}}
        poller.save_state(state)
        self.assertEqual(poller.load_state(), state)
        self.assertEqual(poller.find_new_files(state), [])

    def test_claude_not_starting_keeps_guidance_and_retries(self):
        self.patch("CLAUDE_BIN", str(poller.CONTENT_QUEUE / "missing.exe"))
        self.patch("git_head", lambda: None)
        guidance = poller.GUIDANCE_DIR / "article.md.txt"
        guidance.write_text("use slug b")
        entry = poller.publish_one(self.article)
        self.assertEqual(entry["status"], "error")
        self.assertEqual(guidance.read_text(), "use slug b")
        entry["processed_at"] = "2999-01-01T00:00:00+00:00"  # file not edited since
        self.assertEqual(poller.find_new_files({"processed": {"article.md": entry}}), [self.article])


if __name__ == "__main__":
    unittest.main()
