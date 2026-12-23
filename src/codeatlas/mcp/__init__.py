"""``codeatlas mcp``: a coding agent asks the atlas instead of reading its way around the code.

The server speaks the Model Context Protocol over standard input and output, so any client that
can start a command can use it. It needs the ``mcp`` extra (``codeatlas[mcp]``).

``atlas``   the atlas file: finding it, reading it again when it changes, how old it is
``tools``   what an agent can call, as plain functions that return text
``server``  hands the tools to the protocol
"""
