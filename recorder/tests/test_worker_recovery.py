import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from recorder import worker


class RecorderRecoveryTests(unittest.TestCase):
    def run_capture(self, *, offline_at, first_exit=None, retry_exit=None, retry_progress=False, next_id=None):
        clock = 0
        started = []
        size = 1024
        meta = {
            "id": "test-capture", "stream_id": "123", "title": "Test stream",
            "integrity_flags": [], "recording_started_at": "already set",
        }

        def wait(seconds):
            nonlocal clock
            clock += seconds
            if clock > 2000:
                self.fail("Capture did not finish")
            return False

        def stream_status(_settings):
            if clock < offline_at:
                return {"id": "123"}
            return {"id": next_id} if next_id else None

        def start(_settings, _path):
            started.append(clock)
            exit_after = first_exit if len(started) == 1 else retry_exit

            def poll():
                return 0 if exit_after is not None and clock - started[-1] >= exit_after else None

            return SimpleNamespace(process=SimpleNamespace(poll=poll), output_handle=Mock())

        def current_size(_path):
            nonlocal size
            if retry_progress and len(started) > 1 and clock > started[-1]:
                size += 1024
            return size

        with tempfile.TemporaryDirectory() as directory, patch.multiple(
            worker, build_recording_meta=Mock(return_value=(meta["id"], str(Path(directory) / "capture"), meta)),
            start_download_process=start, stop_download_process=Mock(), get_active_download_size=current_size,
            fetch_stream=stream_status, process_pending_events=Mock(return_value=None),
            record_stream_category=Mock(), discover_twitch_vod=Mock(), save_recording_meta=Mock(), save_state=Mock(),
            collect_process_output=Mock(return_value=([], [])), remux_to_mp4=Mock(return_value="stream.mp4"),
            close_stream_category=Mock(), publish_completed_recording=Mock(), log_event=Mock(),
            shutdown=SimpleNamespace(is_set=lambda: False, wait=wait),
        ), patch.object(worker.time, "time", lambda: clock):
            worker.run_recording_session({}, {"id": "123"}, "poll", "broadcaster")

        self.assertEqual(meta["status"], "completed")
        return meta["integrity_flags"], started

    def test_normal_exit_with_delayed_offline_status(self):
        flags, attempts = self.run_capture(offline_at=105, first_exit=100)
        self.assertEqual(flags, [])
        self.assertEqual(len(attempts), 1)

    def test_terminal_stall_with_delayed_offline_status(self):
        flags, attempts = self.run_capture(offline_at=125)
        self.assertEqual(flags, [])
        self.assertEqual(len(attempts), 1)

    def test_short_retry_tail_is_not_a_recovery(self):
        flags, attempts = self.run_capture(offline_at=144, retry_exit=10, retry_progress=True)
        self.assertEqual(flags, [])
        self.assertEqual(len(attempts), 2)

    def test_sustained_retry_records_a_real_stall_and_recovery(self):
        flags, attempts = self.run_capture(offline_at=164, retry_exit=35, retry_progress=True)
        self.assertEqual(flags, ["download_stalled", "disconnect_recovered"])
        self.assertEqual(len(attempts), 2)

    def test_new_stream_is_not_stitched_to_the_previous_session(self):
        flags, attempts = self.run_capture(offline_at=125, next_id="456")
        self.assertEqual(flags, [])
        self.assertEqual(len(attempts), 1)
