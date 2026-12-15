// The tuner page (tuner.html): the viewer's own map in an embedded frame on the left, every option that changes
// how a map looks on the right (memory/tuner-pages.md: the map frozen, the options scrolling, details under).
// The page itself is in tuner/: the rows (rows.ts), saved picks (persist.ts), the copy box (copy.ts), the
// compare grid (compare.ts), the parts view (parts.ts) and the live numbers (measure.ts).
//
// This is a development page, like gallery.html: open it from `codeatlas view <atlas> --page tuner`, or from
// the dev server. Opened as a file it only says how to start it (tuner.html).
import "./ui/tuner.css";
import { mountTuner } from "./tuner/page";

mountTuner(document.getElementById("tuner")!);
