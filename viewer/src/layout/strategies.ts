// The built-in strategies: Circuit (the default) and Factory. Each registers
// itself from its own folder; this file is the one place every entry point
// imports to have them.
import "./routing";

// The factory layout registers itself (factory/index.ts).
import "../factory";

// The circuit layout registers itself. It is imported here so every entry point that has layouts has it.
import "../circuit";
