"""Boolean flags: `state(true, false)`, with `true`/`false` as its state names
everywhere — declaration, pre/inv/post, impacts, temporal formulas, printer."""

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src", "smt"))

from tasknet_parser import parse_tasknet
from tasknet_printer import print_tasknet_to_string
from tasknet_transforms import apply_transforms
from tasknet_smt import TaskNetSMT
from tasknet_ast import StrVal, StateTimeline

SPEC = """
tasknet Bool {
  end = 100;
  timelines { door : state(true, false) = false; }
  taskdef open_door {
    duration_range [10, 10];
    pre { door = false; }
    impacts { pre { door = true; } post { door = false; } }
  }
  taskdef look { duration_range [5, 5]; inv { door in true; } }
  task o : open_door {}
  task l : look { containedin o; }
  constraints { always (door = true -> active(o)); }
}
"""


def _solve(text):
    tn, _ = apply_transforms(parse_tasknet(text))
    enc = TaskNetSMT(tn)
    return enc.solver.check()


def test_declaration_has_state_names():
    tn = parse_tasknet(SPEC)
    door = next(t for t in tn.timelines if t.id == "door")
    assert isinstance(door, StateTimeline)
    assert door.states == ["true", "false"]
    assert door.initial == "false"


def test_conditions_and_impacts_are_state_names():
    tn = parse_tasknet(SPEC)
    od = next(t for t in tn.tasks if t.id == "open_door")
    assert od.pre[0].cons[0].v == StrVal("false")
    assert {i.how.v.v for i in od.impacts} == {"true", "false"}


def test_schedulable():
    assert str(_solve(SPEC)) == "sat"


def test_wrong_value_is_unsat_not_silent():
    # Requiring door = true before anything opens it cannot be scheduled.
    assert str(_solve(SPEC.replace("pre { door = false; }", "pre { door = true; }"))) == "unsat"


def test_uppercase_names_still_work():
    spec = SPEC.replace("true", "TRUE").replace("false", "FALSE")
    assert str(_solve(spec)) == "sat"


def test_round_trip_through_printer():
    printed = print_tasknet_to_string(parse_tasknet(SPEC))
    assert "state(true, false) = false" in printed
    assert str(_solve(printed)) == "sat"
