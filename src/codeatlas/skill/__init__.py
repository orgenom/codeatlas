"""The exploration skill: model-neutral instructions and the profiles that package them.

The instructions in ``core/`` are written once. A profile says how a host
wants them packaged (a skill folder, a single prompt) and what the host calls
its tools. Adding a host is one profile folder.
"""

from __future__ import annotations

from .profile import Profile, ProfileError, RenderedFile, load_profile, profiles
from .render import CoreInstructions, load_core, render_template

__all__ = [
    "CoreInstructions",
    "Profile",
    "ProfileError",
    "RenderedFile",
    "load_core",
    "load_profile",
    "profiles",
    "render_template",
]
