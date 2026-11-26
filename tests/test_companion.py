import unittest

from gpsmatch.companion import companion_config, match_fixes


def approach_fixes():
    config = companion_config("")
    origin, fork = config["origin"], config["junction"]
    return [
        {
            "timestamp": 1000 * (index + 1),
            "latitude": origin[0] + fraction * (fork[0] - origin[0]),
            "longitude": origin[1] + fraction * (fork[1] - origin[1]),
            "accuracy": 4,
        }
        for index, fraction in enumerate((.15, .21, .27, .33))
    ]


class CompanionTests(unittest.TestCase):
    def test_emits_road_after_enough_device_readings(self):
        fixes = approach_fixes()
        self.assertEqual(match_fixes({"fixes": fixes[:2]})["status"], "collecting")
        estimate = match_fixes({"fixes": fixes, "destination": "Service Road"})
        self.assertEqual(estimate["status"], "estimated")
        self.assertIn("main road", estimate["road"])
        self.assertEqual(estimate, match_fixes({"fixes": fixes, "destination": "Hosur Road"}))

    def test_withholds_estimate_on_large_gap_or_poor_location(self):
        fixes = approach_fixes()
        fixes[-1]["accuracy"] = 28
        self.assertEqual(match_fixes({"fixes": fixes})["status"], "poor_accuracy")
        fixes[-1]["accuracy"] = 4
        fixes[-2]["accuracy"] = 28
        self.assertEqual(match_fixes({"fixes": fixes})["status"], "collecting")
        fixes[-2]["accuracy"] = 4
        fixes[-1]["timestamp"] += 6000
        self.assertEqual(match_fixes({"fixes": fixes})["status"], "collecting")
        fixes[-1]["latitude"] += .02
        self.assertEqual(match_fixes({"fixes": fixes})["status"], "outside_junction")

    def test_invalid_fixes_are_rejected(self):
        bad_inputs = (
            [],
            [None],
            approach_fixes() * 4,
            approach_fixes()[::-1],
            [{**approach_fixes()[0], "latitude": float("nan")}],
        )
        for fixes in bad_inputs:
            with self.subTest(fixes=fixes), self.assertRaises(ValueError):
                match_fixes({"fixes": fixes})
