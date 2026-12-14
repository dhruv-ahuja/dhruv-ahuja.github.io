+++
title = "Understanding the limits of Python function inspection"
description = "How far can I go with a simple policy checker that went through a Python function's source code to see whether it was safe to execute."
date = "2026-12-14"

[taxonomies]
tags = ["python", "ast"]

[extra]
code_walkthroughs = true
+++

I was recently reading about agent sandboxes and how they prevent unwanted code execution. They mostly rely on logical isolation at the VM level, and developers can also build restricted Python REPL environments that provide only a small subset of Python functions and modules.

I wondered whether I could build something even simpler, like a policy checker that scans a Python function, say an agent tool call, and compares it against a list of restricted calls to determine whether it is safe to execute.

Imagine a policy that disallows `os.listdir`; could my checker determine whether the "target" function made this restricted call, either directly or via another function call?

Having dabbled in some Python metaprogramming, I knew this approach would have its limits, because you can't truly prevent dynamic code modification or runtime code execution in this language. What I didn't know was how soon I'd begin hitting those limits. And that was where the fun (and potentially, pain) lay.

This is the investigation behind that checker: walking through source inspection, abstract syntax trees, Python's name resolution rules, and going over the edge cases I left unresolved.

## Understanding the syntax tree

An abstract syntax tree represents the structure of source code: assignments, names, calls, operators, and all other language constructs.

```python
import ast

tree = ast.parse('os.listdir(".")')
call = tree.body[0].value

print(type(call).__name__)       # Call
print(type(call.func).__name__)  # Attribute
print(ast.unparse(call.func))    # os.listdir
```

The interesting part of this tree looks like this:

```
Call
├── func: Attribute
│   ├── value: Name("os")
│   └── attr: "listdir"
└── args: [Constant(".")]
```

The `Call` node tells us that this [expression](https://realpython.com/ref/glossary/expression/) calls something. Its `func` field contains the expression used to find that callable. Here, that is the name `os` followed by the attribute `listdir`. The node representation separates the expression from the argument `"."`.

This gives us enough information to understand how the call was written. However, we haven't followed the `os.listdir` expression to its origin, or looked inside its source. The AST has given us a representation of the source, but working out what those references mean comes next.

While walking the AST is sufficient for trivial use cases, following the function references becomes central to the checker when you consider helpers, imports, and function aliases.

## Extracting a function's source code and calls

[getsource](https://docs.python.org/3.14/library/inspect.html#inspect.getsource) from the `inspect` module retrieves the source of a live function reference with its indentation intact. We must first dedent that code before passing it to `ast.parse`:

```python
import ast
import inspect
import textwrap


def parse_function_source(func):
    source = inspect.getsource(func)
    dedented_source = textwrap.dedent(source)
    return ast.parse(dedented_source)
```

Once we have the tree, we can walk through its nodes and collect the ones representing explicit calls. The extraction step looks roughly like this, with the import handling left out of this small example:

```python
def extract_calls(func):
    tree = parse_function_source(func)
    calls = {}

    for node in ast.walk(tree):
        if isinstance(node, ast.Call):
            label = ast.unparse(node.func)
            calls[label] = node

    return calls
```

`node.func` is the part that represents the expression being called, and it's the part we're interested in. Passing it to `ast.unparse` gives us a string containing Python code for that expression, such as `"os.listdir"`. This also handles longer attribute chains such as `os.path.join`, whose structure contains more than one nested `Attribute` node.

Now consider our original example:

```python
import os

RESTRICTED_FUNCS = {"os.listdir", "sys.exit"}


def tool():
    return os.listdir(".")
```

The extracted mapping contains an `"os.listdir"` entry. Since that string is in our restricted set, the checker can appropriately return a `BLOCKED` result.

Now, if the function makes a `from os import listdir` import inside its body, it can later call `listdir()` without adding the module name. Capturing the `Import` and `ImportFrom` nodes from the function's AST lets us catch that local import, even though our restricted set contains the full path (`os.listdir`).
Keeping full paths also helps us distinguish between a local function, say an `exit` that winds a listener down, versus a program-level `sys.exit`.

With this, our checker can match a direct call expression against a restricted name. This is our baseline.

## Following calls into other functions

Now, say we move the `os.listdir` call out of `tool` and into a separate function, `helper`.

```python
def helper():
    return os.listdir(".")


def tool():
    return helper()
```

If we run `extract_calls(tool)` now, the only key in the mapping is `"helper"`. Since `"helper"` isn't in our restricted set, our checker would mark `tool` as `APPROVED` if we stopped here.

A recursive AST visitor like `ast.NodeVisitor` (via its `generic_visit` method) might seem tempting here since it already walks recursively. But because it only visits the child nodes in a single tree, it would never go beyond the node definition to fetch the source for a `Call` node.

To inspect `helper`, we need to go from the string `"helper"` in `tool`'s AST back to the live `helper` function object itself. Once we have that reference, we can get its source, prepare the tree, and run the exact same checks again.

## Understanding what a call actually refers to

To go from a call node to its target, we must look up what that name refers to in the function's own scope. Python gives us access to the function's global namespace via its [`__globals__`](https://docs.python.org/3/reference/datamodel.html#special-read-only-attributes) hashmap:

```python
target = tool.__globals__["helper"]
assert target is helper
```

For our checker, this becomes the "resolution" part of the job. It checks for a called function like `"helper"` in the target function's globals and then its builtins. But first, it checks whether that name belongs to a local binding or closure and skips resolution, since those need to be handled separately; looking for it in globals might fetch the wrong object.

For calls in the `module.function` format, it works inward from the left. To resolve `os.path.join`, it first finds `os`, then `path`, then `join`.

```
Attribute: os.path.join
├── value: Attribute: os.path
│   ├── value: Name("os")    -> globals["os"]             (module)
│   └── attr: "path"         -> os.__dict__["path"]       (module)
└── attr: "join"             -> os.path.__dict__["join"]  (callable)
```

> **Note:**
>
> To limit the scope of this experiment, we left arbitrary object attributes as unresolved, since accessing them can trigger behavior of their own — which, when you think in terms of a real Python application, can be another can of worms.

### Resolving names and module attributes

With the boilerplate and error messages trimmed out, the core of that resolver looks roughly like:

```python
@dataclasses.dataclass(frozen=True)
class CallResolution:
    reference: Callable | None = None
    reason: str | None = None


def resolve_called_function(func: Callable, node: ast.Call) -> CallResolution:
    if inspect.ismethod(func):
        func = func.__func__

    # ... non-function guard truncated for brevity

    def resolve_expression(expression: ast.expr) -> tuple[Any, str | None]:
        # normal function calls
        if isinstance(expression, ast.Name):
            name = expression.id
            code = func.__code__
            if name in (*code.co_varnames, *code.co_cellvars):
                return None, f"{name} is a parameter or local binding"
            if name in code.co_freevars:
                return None, f"{name} comes from a closure"
            if name in func.__globals__:
                return func.__globals__[name], None
            if name in func.__builtins__:
                return func.__builtins__[name], None
            return None, f"{name} wasn't found in globals or builtins"

        # `module.function`-style calls
        if isinstance(expression, ast.Attribute):
            parent, reason = resolve_expression(expression.value)
            if reason is not None:
                return None, reason
            if not isinstance(parent, types.ModuleType):
                return None, f"'{ast.unparse(expression.value)}' is an arbitrary object"
            if expression.attr not in parent.__dict__:
                return None, f"{expression.attr} not found in module"
            return parent.__dict__[expression.attr], None

        return None, f"unsupported expression: {type(expression).__name__}"

    reference, reason = resolve_expression(node.func)
    if reason is not None:
        return CallResolution(reason=reason)
    if not callable(reference):
        return CallResolution(reason="resolved object isn't callable")

    return CallResolution(reference=reference)
```

### Making `sandbox` recursive

Once we can turn a call node back into a live reference, we can wire the functionality into the main check to make the checker recursive. After the direct name and import checks pass on a function, we loop over every remaining call, resolve its target, and pass that reference right back into our main function, `sandbox`.

```python
RESTRICTED_FUNCS = {"sys.exit", "os.listdir"}

def sandbox(
    func: Callable, restricted_funcs: set[str] = RESTRICTED_FUNCS
) -> SandboxOutput:
    # classes often don't define __name__ methods. the type fallback provides the actual class name
    func_name = getattr(func, "__name__", type(func).__name__)

    if not callable(func) or inspect.isclass(func):
        return SandboxOutput(result_type=ResultType.SKIPPED)

    try:
        # unwrap callable class instances to their __call__ method
        if not inspect.isroutine(func):
            func = func.__call__
        tree = parse_function_source(func)
    except (TypeError, OSError) as ex:
        # many standard libraries or C native extensions don't have source available in Python
        return SandboxOutput(
            ResultType.UNRESOLVED,
            unresolved_calls={func_name: f"source unavailable: {ex}"},
        )

    # this extracts callable node mappings and imported function entries from tree
    called_funcs_map, imported_entries = extract_from_tree(tree)

    # block the execution if we find exact-name matches in restricted funcs
    encountered_restricted_funcs = restricted_funcs.intersection(called_funcs_map)
    if encountered_restricted_funcs:
        return SandboxOutput(
            ResultType.BLOCKED,
            restricted_functions=encountered_restricted_funcs,
        )

    # ... local-import checks truncated for brevity

    for called_func, called_func_node in called_funcs_map.items():
        resolution = resolve_called_function(func, called_func_node)
        if resolution.reason is not None:
            return SandboxOutput(
                ResultType.UNRESOLVED,
                unresolved_calls={called_func: resolution.reason},
            )

        # check this called function's code recursively for any unresolved or blocked calls
        output = sandbox(resolution.reference, restricted_funcs)
        if output.result_type in (ResultType.BLOCKED, ResultType.UNRESOLVED):
            return output

    return SandboxOutput(result_type=ResultType.APPROVED)
```

Take our `helper` example. The first time around, the intersection gives us an empty set, so `sandbox(tool)` resolves `helper` and calls `sandbox(helper)`.

We run the exact same check again, only this time `"os.listdir"` is a key in `called_funcs_map`. `sandbox(helper)` returns `BLOCKED`, and `sandbox(tool)` passes that result back up.

{% code_walkthrough(example="recursion") %}
```python,linenos
def helper():
    return os.listdir(".")


def tool():
    return helper()
```
{% end %}

This loop also introduces two more policy outcomes alongside `APPROVED` and `BLOCKED`:

* **`UNRESOLVED`** means the checker couldn't finish inspecting a call—either because the resolver couldn't find a target reference, or because `parse_function_source` couldn't read the target's Python source.
* **`SKIPPED`** is returned at the entry of `sandbox` when an input isn't callable or is a class, since we only inspect functions and methods.

You might notice the loop only exits early on `BLOCKED` and `UNRESOLVED`, letting any deeper failure bubble straight back up. `SKIPPED` is ignored, which means a parent function can still end up `APPROVED` even when a class constructor inside it went uninspected.

## Where source-based resolution breaks down

Because our checker only resolves module globals, builtins, and module attributes (and needs Python source for everything it recurses into), it hits `UNRESOLVED` for two very different reasons: names it can't resolve, and targets it *does* resolve but can't read source for.

### When we can't resolve a name

Take these two functions:

```python
def from_local_import():
    from os import listdir as scan
    return scan(".")


def from_argument(operation):
    return operation(".")
```

Both hit our `co_varnames` guard and return `UNRESOLVED`, but for different reasons.

- In `from_local_import`, the `from os import listdir as scan` binding is right there in the AST. Supporting local import aliases is just unfinished POC work on my end.

- In `from_argument`, the AST only gives us the parameter name `operation`; the actual callable comes from the caller at runtime.

We run into a similar wall with instance calls like `self.helper()`. Passing a bound method directly into `sandbox` works fine, because we can inspect its underlying function. However, once inside a function body we don't know what `self` or another object holds without resolving its instance attributes.

### When we have the callable but can't get its source

Even when the resolver *does* find the exact object, recursive inspection runs into another wall. A simple alias is enough to bamboozle our checker:

```python
scan = os.listdir


def tool():
    return scan(".")
```

Our string-based check looks for `"os.listdir"` and misses because the call label has now changed to `"scan"`. `resolve_called_function` still resolves `scan` straight to `os.listdir` in `tool.__globals__`, but this POC doesn't compare resolved objects against `RESTRICTED_FUNCS`—it just hands `os.listdir` back to `sandbox`. Since `os.listdir` is a C built-in with no Python source, `inspect.getsource` raises a `TypeError`, and we end up with `UNRESOLVED` instead of `BLOCKED`.

[![Python REPL showing inspect.isfunction(os.listdir) returning False and inspect.getsource(os.listdir) raising TypeError](/images/ast_checker/inspect_builtin_error.png)](/images/ast_checker/inspect_builtin_error.png)

We could fix this specific alias by comparing resolved objects against a restricted set before trying to read their source, blocking `os.listdir` without needing its internals. Source-based recursion still hits a wall on any native or compiled callable, though — unlike `helper()`, there's no Python body for us to inspect.

## What our checker sees and what actually runs

### Rebinding a global inside `tool`

Even when we resolve a name cleanly and have full Python source for it, `__globals__` only tells us what that name points to *at inspection time*. Nothing stops the function from changing that binding before it makes the call:

{% code_walkthrough(example="rebinding") %}
```python,linenos
def allowed():
    return "allowed"


def blocked():
    return os.listdir(".")


selected = allowed


def tool():
    global selected
    selected = blocked
    return selected()
```
{% end %}

Before `tool` runs, `tool.__globals__["selected"]` points to `allowed`, so `sandbox(tool)` inspects `allowed` and returns `APPROVED`. When `tool` actually executes, it rebinds `selected` to `blocked` right before calling it.

Now, say we run `sandbox(tool)` once again. Since we declared `selected` as a global, it still points to `blocked` even after `tool` has returned. This time around, our checker inspects `blocked`, finds the `os.listdir` call and returns `BLOCKED`, even though we haven't changed a single line of code in `tool`.

A smarter static analyzer could track a simple reassignment like this one, though our trivial POC doesn't. For me, the broader issue is that shared state like globals is unfrozen, and holding a reference to the function object does not guarantee the names inside it will still point to the same objects at runtime.

### When reading an attribute runs code

Not only that, since Python can run code through operations that aren't explicit calls at all, our checker scanning only for `ast.Call` nodes completely misses them.

```python
class Report:
    @property
    def files(self):
        return os.listdir(".")


def tool(report):
    return report.files
```

To `ast.walk`, `report.files` is an attribute lookup, not a `Call` node. The extractor finds zero calls in `tool`, so the checker returns `APPROVED` while completely missing the `os.listdir(".")` hidden inside the property getter.

Python's [data model](https://docs.python.org/3.14/reference/datamodel.html#special-method-names) creates the same blind spot for operators, iteration, and custom attribute access. This is also why our resolver earlier only looked inside module `__dict__` entries instead of calling `getattr` on arbitrary objects: touching an attribute during inspection can end up running user code.

### Passing code to `exec`

Now consider `exec("os.listdir('.')")`. Our extractor picks up the call to `exec`, but `"os.listdir('.')"` is just a string in this AST. We could pass that string to `ast.parse` and pick up the `os.listdir` call as well.

But say `tool` accepts a `code` argument and calls `exec(code)`. We're back to the problem we ran into with `from_argument` earlier. Looking at `tool` alone, we don't know what the caller will pass in.

In both cases, our checker tries to fetch the source of `exec` and returns `UNRESOLVED` since it's a built-in. We could add `"exec"` to `RESTRICTED_FUNCS` if we wanted to block `exec` altogether.

## So, what does an approval actually mean? (and why I stopped here)

In this POC, an `APPROVED` result doesn't mean a function is safe to execute. It only indicates that the checks we implemented ran to completion without hitting a `BLOCKED` or `UNRESOLVED` call. Skipped class constructors, rebound globals, and implicit attribute lookups like `report.files` all simply slip past our checker.

During my research into alternative solutions, I learnt that I could:

- try moving these checks to the runtime by wrapping call sites to inspect the callables an expression actually evaluates to, or,

- develop my own REPL that provides only a subset of Python's functionalities. This is particularly useful to have AI agents run tool calls or arbitrary scripts.

Either of these would have required a massive time investment, and I had learnt what I intended to from this activity. So I decided to stop here instead of diving into the rabbit hole that these alternative approaches definitely lead towards.

Some of the missing pieces here are just unfinished POC work: local import aliases, closures, and matching resolved objects against a restricted set instead of string names. Others are limits of inspecting a single function before it runs, where the information needed to know what will execute simply isn't there yet.

If you want to go further into reading and transforming Python ASTs, check out [Alex Hall's hands-on AST walkthrough](https://pydantic.dev/articles/eval-type-backport), which was immensely helpful in getting my foot in the door, and resolving some fundamental doubts.
