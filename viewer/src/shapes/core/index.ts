// Registers the core pack's eighteen shapes. Adding a shape is one new file
// plus one line here. A plugin does the same through `viewer.shapes.register`.
import { shapes } from "../types";
import { beacon } from "./beacon";
import { block } from "./block";
import { arc, line, pipe } from "./connectors";
import { drum } from "./drum";
import { figure } from "./figure";
import { dome, fence, plate, tint } from "./enclosures";
import { gate } from "./gate";
import { hall } from "./hall";
import { hub } from "./hub";
import { orb } from "./orb";
import { pebble } from "./pebble";
import { shelf } from "./shelf";
import { tablet } from "./tablet";

shapes
  .register("block", block)
  .register("pebble", pebble)
  .register("drum", drum)
  .register("orb", orb)
  .register("gate", gate)
  .register("tablet", tablet)
  .register("hub", hub)
  .register("hall", hall)
  .register("beacon", beacon)
  .register("figure", figure)
  .register("shelf", shelf)
  .register("line", line)
  .register("arc", arc)
  .register("pipe", pipe)
  .register("plate", plate)
  .register("dome", dome)
  .register("fence", fence)
  .register("tint", tint);
