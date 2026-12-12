# Field guide: discord.py

Assumes discord.py 2.x (async `setup`, `setup_hook`, `app_commands`, intents required). Forks (pycord, nextcord, disnake) share the shape; their decorator names differ and only the common ones are matched.

## How a bot is put together

- **One process, one bot object.** `bot = commands.Bot(command_prefix=..., intents=...)`, a subclass of it, or a bare `discord.Client`. It is a `discord-bot` unit, with the names of its cogs. Where a `pyproject.toml` or a requirements file is beside or above it, the bot is folded into that python project unit (`detail.also`, `detail.object`): one entity. It is started by `bot.run(TOKEN)` or `async with bot: await bot.start(TOKEN)`, and holds one WebSocket to Discord's gateway.
- **Cogs are the modules.** A class deriving from `commands.Cog` groups commands, listeners and loops for one feature. Its file ends with `async def setup(bot): await bot.add_cog(X(bot))`.
- **Extensions are loaded by string.** `await bot.load_extension("cogs.music")`, usually in `setup_hook`, often in a loop over the `cogs` folder. Nothing imports a cog. The survey resolves the literal strings as exact references and the f-string loop as references by name to every module in that folder that has a `setup`.
- **Two kinds of command.** Prefix commands (`@commands.command()`, parsed from a message, need the message-content intent) and application commands (`@app_commands.command()`, `@bot.tree.command()`: slash commands and context menus, registered with Discord by `await bot.tree.sync()`). Hybrid commands are both.
- **Everything else is an event.** `on_message`, `on_member_join`, `on_raw_reaction_add`... delivered only if the matching intent is on in code and, for privileged ones, in the developer portal.

## Entry points

- `bot-start` (lifecycle): where the process begins. Then `setup_hook` (load extensions, open the database, sync commands), then `on_ready` (may fire more than once: reconnects).
- `bot-commands` (python pack, counts prefix and app commands together) and `slash-commands` (app and hybrid commands only): one line per file. A member is the trigger.
- `bot-components` (person): buttons, selects and modals. Their callbacks continue a story that a command started.
- `bot-events` (event): listeners. `schedule` (timer): `@tasks.loop(...)`, started with `.start()` in `cog_load` or `__init__`.

## Links a regex cannot see

- Cog to cog through the bot: `self.bot.get_cog("Music")`, attributes hung on the bot (`bot.db`, `bot.session`), and `bot.dispatch("custom_event")` answered by `on_custom_event` listeners elsewhere.
- Checks and error handlers (`@commands.has_permissions`, `cog_check`, `on_command_error`, `tree.error`) that run around every command without being called.
- Persistent views re-attached at start by `bot.add_view(...)`, matched to old messages by `custom_id`.

## Story skeleton

Member types a command -> Discord gateway -> interaction or message event -> bot dispatches to the cog's command -> checks and cooldowns -> handler reads or writes a store or calls an outside API -> `interaction.response.send_message(...)` within 3 seconds (or `defer()` then `followup`) -> optional view with buttons -> component callback later.

## Traps

- The python pack also reports `@bot.command()` as `cli`. It is a chat command: ignore that line in a bot.
- Channel, guild and role ids in code (`discord-id` literals) tie the bot to one server. Say so.
- Do not make an entity per command. Group by cog; draw Discord as one outside system and the gateway connection as the single way in.
- Blocking calls (`requests`, `time.sleep`) inside handlers stall the whole bot.
