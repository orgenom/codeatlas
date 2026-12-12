# Field guide: Godot

True of every Godot project, and not something the survey can decide for you.

## How a Godot game is put together

- **`res://` is the folder holding `project.godot`.** Every path in scripts and scenes is relative to it.
- **Scenes compose, scripts behave.** A `.tscn` is a tree of nodes that may instance other scenes and attach scripts. The survey counts scenes separately from code and reads their `ext_resource` lines as exact references, so a scene that uses a script shows up in `refs`.
- **Autoloads are global singletons.** The engine creates them before the first scene and every script can reach them by name. Each is an entry point candidate. They are usually the hubs: tag the important ones `hub`, and expect many `depends_on` links into them.
- **`class_name` makes a script global.** Other scripts use the name with no import. `refs` finds these by name (`basis: name`), which is usually right: open one before relying on it.
- **Signals decouple.** The emitter declares `signal x` and calls `x.emit()`. Someone else calls `x.connect(handler)`, often one composition root that wires everything. Write this as `notifies` from the emitter to the listener, with the signal name as `label`, and cite both the line that emits and the line that connects. `refs` proposes these for custom signals that one script declares: a candidate `notifies` link with the connect line and the first emit line as evidence. A signal declared under the same name in two scripts is left to you.
- **Native code arrives through `.gdextension`.** The file names the entry symbol and the built libraries. The C++ side registers classes that scripts then use by name. Link the script side to the native unit with `calls` and the label `GDExtension`.

## Entry points

- The main scene is the real start. Trace its root script's `_ready`.
- `_ready`, `_process`, `_physics_process` and `_input` are engine callbacks on nearly every script. They are not entry points. A flow passes through them: "each frame, the engine calls `_process`".
- Editor add-ons (`plugin.cfg`), `@tool` scripts and `EditorScript`s start when the editor does. Unless the add-on is the product, tag them `minor-entry`.
- Scenes that can be run on their own (test scenes, prototypes) are `minor-entry` too.
- Scripts extending `SceneTree` or `MainLoop` are command-line programs run with `--script`.

## What to leave out

- `.godot/`, `*.import` and `*.uid` are written by the editor. The survey already ignores them and says so.
- Art, audio and fonts are assets. Add their folders to the source's `ignore` unless the pipeline that produces them is part of the story.
- Do not make an entity per scene. Group scenes by what they are for (levels, UI, actors) and name the few that matter.

## Layers that often exist

Autoload services, gameplay systems, entities and components, UI, data resources (`.tres`), tools and editor add-ons, native kernels. Use the names the repository's own documents use.
