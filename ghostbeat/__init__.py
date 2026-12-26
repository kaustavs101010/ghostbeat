"""Ghostbeat: find the heartbeat hiding in brainwave (EEG) recordings,
and time whether the heart wakes up before the brain during sleep.

Made by Kaustav Sharma. Not a medical device; for wellness, education
and research only.
"""
from .errors import GhostbeatError
from .heartbeat import (detect_r_peaks_ecg, find_heartbeats_in_eeg, periodicity_score,
                        remove_heartbeats, score_beats, heart_rate_error)
from .leak import heart_leak, is_referenced
from .wake import (wake_events, heart_rate_curve, brain_activity_curve, onset_time,
                   head_starts, event_average, bootstrap_median, curve_onset, average_head_start)

__version__ = "0.5.1"
__all__ = [
    "GhostbeatError", "detect_r_peaks_ecg", "find_heartbeats_in_eeg", "periodicity_score",
    "remove_heartbeats", "score_beats", "heart_rate_error", "wake_events", "heart_rate_curve",
    "brain_activity_curve", "onset_time", "head_starts", "event_average", "bootstrap_median",
    "heart_leak", "is_referenced", "curve_onset", "average_head_start",
]
