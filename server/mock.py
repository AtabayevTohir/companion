"""Demo mode: canned, clearly labelled responses so the product can be shown without any API key.

Every response here sets "demo": True; the UI shows a "Demo response" badge for them.
Only the topics below are covered; anything else gets an honest "connect a free key" answer.
"""

from __future__ import annotations

import copy
import re
from typing import Any

LESSONS: list[tuple[re.Pattern[str], dict[str, Any]]] = []


def _add(pattern: str, lesson: dict[str, Any]) -> None:
    LESSONS.append((re.compile(pattern, re.I), lesson))


_add(r"recurs|factorial", {
    "kind": "lesson", "title": "Recursion, step by step", "subject": "Programming", "topic": "Recursion", "level": "beginner",
    "summary": "**Recursion** is when a function solves a problem by calling itself on a *smaller* version of the same problem, until it reaches a case simple enough to answer directly (the **base case**).",
    "givens": [{"sym": "n", "value": 4, "unit": "", "name": "input"}],
    "steps": [
        {"kind": "explain", "say": "Think of Russian nesting dolls. To open the whole set, you open one doll, and inside is a smaller version of the same problem.",
         "text": "Recursion = solving a problem by reducing it to a **smaller copy of itself**.",
         "visual": [{"t": "emoji", "p": [2, 3.2], "s": "🪆", "size": "xl"}, {"t": "box", "id": "def", "p": [5, 1.6, 13, 2.2], "s": "A function that calls itself on a smaller input", "c": "y"},
                    {"t": "list", "x": 5, "y": 5, "w": 13, "title": "Every recursive function needs", "items": ["a base case: when to stop", "a recursive case: call itself on a smaller input"]}]},
        {"kind": "code", "say": "Here is factorial in Python. Line two is the base case. Line three calls the same function with n minus one.",
         "text": "```python\ndef fact(n):\n    if n <= 1:          # base case\n        return 1\n    return n * fact(n - 1)   # recursive case\n```",
         "visual": [{"t": "code", "id": "code", "x": 1, "y": 1.2, "w": 11, "lang": "python", "lines": ["def fact(n):", "    if n <= 1:", "        return 1", "    return n * fact(n - 1)"], "highlight": [2, 4],
                     "notes": [[2, "base case"], [4, "recursive call"]]}]},
        {"kind": "explain", "say": "Calling fact of four creates a chain of calls, each one smaller, until fact of one stops the chain.",
         "text": "Each call waits for the smaller call below it.",
         "visual": [{"t": "tree", "id": "tree", "x": 1, "y": 1, "w": 12, "root": {"text": "fact(4)", "children": [{"text": "fact(3)", "children": [{"text": "fact(2)", "children": [{"text": "fact(1) = 1"}]}]}]}},
                    {"t": "stack", "x": 14, "y": 1, "w": 5, "frames": ["fact(1)", "fact(2)", "fact(3)", "fact(4)"], "label": "Call stack"}]},
        {"kind": "check", "say": "Quick check before we continue.", "text": "**Check your understanding.**",
         "check": {"type": "choice", "q": "What happens if we delete the base case (lines 2–3)?", "choices": ["It returns 0", "It calls itself forever until the stack overflows", "It returns n", "Python skips the call"],
                   "answer": 1, "hint": "What would stop fact(n - 1) from calling fact again?", "why": "Without a base case nothing stops the calls, so the call stack grows until Python raises RecursionError."}},
        {"kind": "calc", "say": "On the way back, the answers multiply together: four times three times two times one equals {result}.",
         "text": "Results return upward: 1 → 2 → 6 → **{result}**.",
         "calcs": [{"sym": "result", "expr": "n*(n-1)*(n-2)*1", "value": 24, "unit": ""}],
         "visual": [{"t": "highlight", "target": "tree"}, {"t": "eq", "p": [14, 9.6], "s": "fact(4) = {result}", "c": "g"}]},
        {"kind": "summary", "say": "Remember: base case, recursive case, and every call must move closer to the base case.",
         "text": "**Checklist:** base case ✓ · recursive case ✓ · input gets smaller ✓",
         "visual": [{"t": "erase", "target": "tree"}, {"t": "flow", "nodes": [{"id": "a", "text": "Is the input small enough?", "x": 1, "y": 4, "w": 5}, {"id": "b", "text": "Return the answer (base case)", "x": 8, "y": 1.5, "w": 5, "c": "g"},
                    {"id": "c", "text": "Call yourself on a smaller input", "x": 8, "y": 7, "w": 5, "c": "y"}], "edges": [["a", "b", "yes"], ["a", "c", "no"], ["c", "a", ""]]}]},
    ],
    "answer": "fact(4) = {result}", "next_topics": ["Call stack", "Recursion vs iteration", "Memoization"],
    "followups": ["How is recursion different from a loop?", "What is a stack overflow?", "Show recursion with a binary tree"],
})

_add(r"supply|demand|equilibrium|market price|economics", {
    "kind": "explain", "title": "Supply, demand and the market price", "subject": "Economics", "topic": "Supply and demand", "level": "beginner",
    "summary": "The market price settles where the amount buyers want (**demand**) equals the amount sellers offer (**supply**). This point is the **equilibrium**.",
    "givens": [{"sym": "a", "value": 10, "unit": "$", "name": "demand intercept"}, {"sym": "c", "value": 2, "unit": "$", "name": "supply intercept"}],
    "steps": [
        {"kind": "explain", "say": "When the price is high, people buy less. So the demand curve slopes down.", "text": "**Demand:** higher price → smaller quantity bought.",
         "visual": [{"t": "graph", "id": "g", "x": 2, "y": 1, "w": 11, "h": 9.5, "curves": [{"expr": "a - x", "label": "Demand", "c": "b"}], "xmin": 0, "xmax": 8, "ymin": 0, "ymax": 10, "xlabel": "Quantity", "ylabel": "Price"}]},
        {"kind": "explain", "say": "Sellers want to sell more when the price is high. So the supply curve slopes up.", "text": "**Supply:** higher price → more offered for sale.",
         "visual": [{"t": "graph", "x": 2, "y": 1, "w": 11, "h": 9.5, "axes": False, "curves": [{"expr": "c + x", "label": "Supply", "c": "o"}], "xmin": 0, "xmax": 8, "ymin": 0, "ymax": 10}]},
        {"kind": "calc", "say": "The curves cross where demand equals supply: quantity {Qe} and price {Pe} dollars.",
         "text": "Set demand = supply: 10 − Q = 2 + Q → **Q = {Qe}**, **P = ${Pe}**.",
         "calcs": [{"sym": "Qe", "expr": "(a - c)/2", "value": 4}, {"sym": "Pe", "expr": "a - Qe", "value": 6}],
         "visual": [{"t": "graph", "x": 2, "y": 1, "w": 11, "h": 9.5, "axes": False, "curves": [], "xmin": 0, "xmax": 8, "ymin": 0, "ymax": 10, "points": [[4, 6, "Equilibrium"]]}],
         "notes": ["Above the equilibrium price: surplus", "Below it: shortage"]},
        {"kind": "check", "say": "Your turn to predict.", "text": "**Predict.**",
         "check": {"type": "choice", "q": "A new trend makes more people want the product (demand shifts right). What happens to the equilibrium price?", "choices": ["It rises", "It falls", "It stays the same"],
                   "answer": 0, "hint": "Move the demand curve to the right and look where it now crosses supply.", "why": "Higher demand at every price means the curves cross higher up: price and quantity both rise."}},
        {"kind": "summary", "say": "Here is a cheat sheet of what happens when each curve shifts.", "text": "Cheat sheet of curve shifts.",
         "visual": [{"t": "table", "x": 14, "y": 1.2, "w": 5.8, "rows": [["Change", "Price", "Qty"], ["Demand ↑", "↑", "↑"], ["Demand ↓", "↓", "↓"], ["Supply ↑", "↓", "↑"], ["Supply ↓", "↑", "↓"]]}]},
    ],
    "answer": "Q = {Qe}, P = ${Pe}", "next_topics": ["Price elasticity", "Shifts vs movements along a curve", "Price controls"],
    "followups": ["What is a surplus?", "Why do curves shift?", "Give a real-world example"],
})

_add(r"photosynth|chlorophyll|plants? make", {
    "kind": "explain", "title": "How photosynthesis works", "subject": "Biology", "topic": "Photosynthesis", "level": "beginner",
    "summary": "Plants use **light energy** to turn **carbon dioxide and water** into **glucose** (food) and release **oxygen**. It happens in the chloroplasts.",
    "steps": [
        {"kind": "explain", "say": "A leaf takes in three things: sunlight, water from the roots, and carbon dioxide from the air.", "text": "Inputs: **light**, **water (H₂O)**, **carbon dioxide (CO₂)**.",
         "visual": [{"t": "emoji", "p": [1, 2.5], "s": "☀️", "size": "xl"}, {"t": "emoji", "p": [8.5, 7.5], "s": "🌿", "size": "xl"},
                    {"t": "flow", "nodes": [{"id": "sun", "text": "Sunlight", "x": 3.5, "y": 1.2, "w": 3.5, "c": "y"}, {"id": "w", "text": "Water (roots)", "x": 1, "y": 9.2, "w": 4, "c": "b"},
                    {"id": "co2", "text": "CO₂ (air)", "x": 13.5, "y": 1.2, "w": 3.5, "c": "w"}, {"id": "leaf", "text": "Chloroplast", "x": 8, "y": 4.6, "w": 4, "c": "g"}],
                     "edges": [["sun", "leaf", ""], ["w", "leaf", ""], ["co2", "leaf", ""]]}]},
        {"kind": "explain", "say": "Inside the chloroplast, the green pigment chlorophyll captures the light energy and uses it to build glucose.",
         "text": "**Products:** glucose (stored energy) and oxygen (released).",
         "visual": [{"t": "flow", "nodes": [{"id": "leaf2", "text": "Chloroplast", "x": 8, "y": 4.6, "w": 4, "c": "g"}, {"id": "glu", "text": "Glucose (food)", "x": 14, "y": 8.4, "w": 4.5, "c": "o"},
                    {"id": "o2", "text": "Oxygen (O₂)", "x": 14, "y": 5, "w": 4, "c": "b"}], "edges": [["leaf2", "glu", ""], ["leaf2", "o2", ""]]}]},
        {"kind": "explain", "say": "Here is the whole process as one balanced equation.", "text": "6CO₂ + 6H₂O → C₆H₁₂O₆ + 6O₂",
         "visual": [{"t": "erase", "target": "all"}, {"t": "box", "p": [1, 10.6, 18, 1.2], "s": "6CO₂ + 6H₂O  —light→  C₆H₁₂O₆ + 6O₂", "c": "y"}]},
        {"kind": "check", "say": "Let us check.", "text": "**Check.**",
         "check": {"type": "choice", "q": "A plant is kept in a dark cupboard for two days. What happens to its glucose production?", "choices": ["It increases", "It almost stops", "It stays the same", "It switches to producing CO₂ only"],
                   "answer": 1, "hint": "Which input is missing in the dark?", "why": "Without light there is no energy to drive photosynthesis, so glucose production almost stops."}},
        {"kind": "summary", "say": "Remember the cycle: what plants release, animals breathe in, and what animals breathe out, plants use.", "text": "Photosynthesis and respiration form a cycle.",
         "visual": [{"t": "cycle", "x": 4.5, "y": 6.2, "r": 2.8, "items": ["Plants make O₂", "Animals breathe O₂", "Animals release CO₂", "Plants use CO₂"]}]},
    ],
    "next_topics": ["Cellular respiration", "Chloroplast structure", "Limiting factors of photosynthesis"],
    "followups": ["Why are leaves green?", "What is cellular respiration?", "How does temperature affect it?"],
})

_add(r"world war|ww2|wwii|second world", {
    "kind": "lesson", "title": "World War II: an overview", "subject": "History", "topic": "World War II", "level": "beginner",
    "summary": "World War II (1939–1945) was a global war between the **Allies** (UK, USSR, USA, China and others) and the **Axis** (Germany, Italy, Japan). It started with Germany's invasion of Poland and ended with Germany's and Japan's surrender in 1945.",
    "steps": [
        {"kind": "explain", "say": "Historians usually point to four big causes that came together in the nineteen thirties.", "text": "Main causes",
         "visual": [{"t": "mindmap", "x": 10, "y": 6, "center": "Causes of WWII", "branches": ["Treaty of Versailles resentment", "Great Depression", "Rise of fascism", "Policy of appeasement"]}]},
        {"kind": "explain", "say": "Now the key events on a timeline, from the invasion of Poland to the surrender of Japan.", "text": "Key events",
         "visual": [{"t": "erase", "target": "all"}, {"t": "timeline", "id": "tl", "x": 1, "y": 10, "w": 18, "events": [["1939", "Germany invades Poland"], ["1941", "Attack on USSR; Pearl Harbor"], ["1944", "D-Day landings"], ["1945", "Germany, then Japan surrender"]]}]},
        {"kind": "check", "say": "A question about the timeline.", "text": "**Check.**",
         "check": {"type": "choice", "q": "Which event brought the United States into the war?", "choices": ["Invasion of Poland", "Attack on Pearl Harbor", "D-Day landings", "Fall of Berlin"], "answer": 1,
                   "hint": "Look at what happened in December 1941.", "why": "Japan attacked the US naval base at Pearl Harbor in December 1941; the US declared war the next day."}},
        {"kind": "summary", "say": "The war reshaped the world: the United Nations was founded and two superpowers emerged.", "text": "Consequences",
         "visual": [{"t": "list", "x": 1, "y": 1, "w": 18, "title": "Consequences", "items": ["United Nations founded (1945)", "USA and USSR become superpowers → Cold War", "Decolonisation speeds up in Asia and Africa"]}]},
    ],
    "next_topics": ["Treaty of Versailles", "The Cold War", "Founding of the United Nations"],
    "followups": ["Why did appeasement fail?", "What was the Eastern Front?", "How did the war end in Asia?"],
})

_add(r"present perfect|grammar|tense", {
    "kind": "explain", "title": "The Present Perfect tense", "subject": "English", "topic": "Present Perfect", "level": "beginner",
    "summary": "Use the **Present Perfect** (*have/has + past participle*) for past actions that are **connected to now**: experiences, results, and situations that are still continuing.",
    "steps": [
        {"kind": "explain", "say": "The present perfect links the past to now. The action happened before now, but it matters now.", "text": "Past → **now** connection.",
         "visual": [{"t": "arrow", "p": [1, 6, 19, 6], "c": "w"}, {"t": "text", "p": [1.2, 7], "s": "past", "c": "gray"}, {"t": "text", "p": [12.6, 7], "s": "NOW", "c": "y"},
                    {"t": "line", "p": [13, 4.8, 13, 7.2], "c": "y"}, {"t": "curve", "pts": [[5, 6], [8, 3.5], [12.8, 5.6]], "c": "g"}, {"t": "text", "p": [5.5, 3.2], "s": "I have lost my keys (so I can't get in now)", "c": "g"}]},
        {"kind": "explain", "say": "The form is have or has plus the past participle.", "text": "Form",
         "visual": [{"t": "table", "x": 1, "y": 8, "w": 18, "rows": [["Subject", "Auxiliary", "Past participle", "Example"], ["I / you / we / they", "have", "worked, eaten", "We have finished."], ["he / she / it", "has", "seen, gone", "She has gone home."]]}]},
        {"kind": "check", "say": "Choose the correct form.", "text": "**Check.**",
         "check": {"type": "choice", "q": "I ___ in Tashkent since 2020.", "choices": ["live", "lived", "have lived", "am living"], "answer": 2,
                   "hint": "'Since 2020' means it started in the past and is still true now.", "why": "A situation that started in the past and continues now uses the present perfect: I have lived."}},
        {"kind": "summary", "say": "Watch out: with a finished time like yesterday or in twenty nineteen, use the past simple instead.", "text": "Present perfect vs past simple",
         "visual": [{"t": "erase", "target": "all"}, {"t": "venn", "x": 10, "y": 5.4, "labelA": "Present perfect", "labelB": "Past simple", "a": "ever, never, since, yet", "b": "yesterday, in 2019, ago", "ab": "past actions"}]},
    ],
    "next_topics": ["Past simple vs present perfect", "Present perfect continuous", "Irregular verbs"],
    "followups": ["When do I use 'for' and 'since'?", "Give me 5 practice sentences", "What about 'just', 'already' and 'yet'?"],
})

_add(r"quadratic|x\^2|x²|parabola|discriminant", {
    "kind": "solve", "title": "Solving a quadratic equation", "subject": "Mathematics", "topic": "Quadratic equations", "level": "intermediate",
    "summary": "Solve **x² − x − 6 = 0** with the discriminant: D = b² − 4ac, then x = (−b ± √D) / 2a. The roots are **x = 3** and **x = −2**.",
    "givens": [{"sym": "a", "value": 1, "unit": ""}, {"sym": "b", "value": -1, "unit": ""}, {"sym": "c", "value": -6, "unit": ""}],
    "steps": [
        {"kind": "explain", "say": "A quadratic makes a U-shaped curve, a parabola. Its solutions are where the curve crosses the x axis.", "text": "Roots = where the parabola crosses the x-axis.",
         "visual": [{"t": "graph", "id": "g", "x": 2, "y": 0.8, "w": 11, "h": 10, "curves": [{"expr": "a*x^2 + b*x + c", "label": "y = x² − x − 6", "c": "y"}], "xmin": -4, "xmax": 5, "ymin": -8, "ymax": 8, "xlabel": "x", "ylabel": "y"}]},
        {"kind": "calc", "say": "First the discriminant: b squared minus four a c equals {D}. It is positive, so there are two roots.", "text": "D = b² − 4ac = **{D}** > 0 → two roots.",
         "calcs": [{"sym": "D", "expr": "b^2 - 4*a*c", "value": 25}], "visual": [{"t": "eq", "p": [14, 2], "s": "D = b² − 4ac = {D}"}]},
        {"kind": "check", "say": "Before I show the roots, try one yourself.", "text": "**Your turn.**",
         "check": {"type": "number", "q": "Use x = (−b + √D) / 2a. What is the larger root?", "answer_expr": "(-b + sqrt(D))/(2*a)", "hint": "−b = 1 and √D = 5.", "why": "(1 + 5) / 2 = 3."}},
        {"kind": "calc", "say": "The roots are {x1} and {x2}. You can see both on the graph.", "text": "x₁ = **{x1}**, x₂ = **{x2}**",
         "calcs": [{"sym": "x1", "expr": "(-b + sqrt(D))/(2*a)", "value": 3}, {"sym": "x2", "expr": "(-b - sqrt(D))/(2*a)", "value": -2}],
         "visual": [{"t": "graph", "x": 2, "y": 0.8, "w": 11, "h": 10, "axes": False, "curves": [], "xmin": -4, "xmax": 5, "ymin": -8, "ymax": 8, "points": [[3, 0, "x₁ = {x1}"], [-2, 0, "x₂ = {x2}"]]},
                    {"t": "eq", "p": [14, 3.4], "s": "x₁ = {x1},  x₂ = {x2}", "c": "g"}]},
        {"kind": "summary", "say": "Check by multiplying: the product of the roots equals c over a.", "text": "Check: x₁·x₂ = c/a = −6 ✓",
         "calcs": [{"sym": "prod", "expr": "x1*x2", "value": -6}], "visual": [{"t": "eq", "p": [14, 4.8], "s": "x₁·x₂ = {prod} = c/a ✓", "c": "b"}]},
    ],
    "answer": "x₁ = {x1}, x₂ = {x2}", "next_topics": ["Vieta's formulas", "Completing the square", "Graphs of quadratic functions"],
    "followups": ["What if D is negative?", "Solve it by factoring instead", "How do I find the vertex?"],
})

_add(r"neural|deep learning|machine learning|\bai\b|perceptron", {
    "kind": "explain", "title": "How a neural network works", "subject": "Artificial Intelligence", "topic": "Neural networks", "level": "beginner",
    "summary": "A neural network is layers of simple units (**neurons**). Each one multiplies its inputs by **weights**, adds them up, and passes the result on. **Training** adjusts the weights to reduce mistakes.",
    "givens": [{"sym": "x1", "value": 2, "unit": ""}, {"sym": "w1", "value": 0.5, "unit": ""}, {"sym": "x2", "value": 1, "unit": ""}, {"sym": "w2", "value": -1, "unit": ""}, {"sym": "bias", "value": 0.5, "unit": ""}],
    "steps": [
        {"kind": "explain", "say": "Data enters on the left, passes through hidden layers, and a prediction comes out on the right.", "text": "Input layer → hidden layer → output.",
         "visual": [{"t": "flow", "nodes": [{"id": "i1", "text": "Input 1", "x": 1, "y": 2, "w": 3}, {"id": "i2", "text": "Input 2", "x": 1, "y": 7, "w": 3},
                    {"id": "h1", "text": "Neuron", "x": 8, "y": 1.2, "w": 3, "c": "y"}, {"id": "h2", "text": "Neuron", "x": 8, "y": 4.6, "w": 3, "c": "y"}, {"id": "h3", "text": "Neuron", "x": 8, "y": 8, "w": 3, "c": "y"},
                    {"id": "o", "text": "Prediction", "x": 15, "y": 4.6, "w": 4, "c": "g"}],
                     "edges": [["i1", "h1", ""], ["i1", "h2", ""], ["i1", "h3", ""], ["i2", "h1", ""], ["i2", "h2", ""], ["i2", "h3", ""], ["h1", "o", ""], ["h2", "o", ""], ["h3", "o", ""]]}]},
        {"kind": "calc", "say": "One neuron: multiply each input by its weight, add the bias. Here that gives {z}.", "text": "z = w₁x₁ + w₂x₂ + b = **{z}**",
         "calcs": [{"sym": "z", "expr": "w1*x1 + w2*x2 + bias", "value": 0.5}], "visual": [{"t": "erase", "target": "all"}, {"t": "eq", "p": [1, 11.4], "s": "z = w₁·x₁ + w₂·x₂ + b = {z}"}]},
        {"kind": "check", "say": "Think about this one.", "text": "**Check.**",
         "check": {"type": "choice", "q": "During training, what does the network actually change?", "choices": ["The input data", "The weights and biases", "The number of inputs", "The activation function's name"], "answer": 1,
                   "hint": "Which numbers multiply the inputs?", "why": "Training uses the error to nudge every weight and bias so the next prediction is a bit better."}},
        {"kind": "summary", "say": "Training is a loop: predict, measure the error, adjust the weights, and repeat thousands of times.", "text": "The training loop",
         "visual": [{"t": "erase", "target": "all"}, {"t": "cycle", "x": 15.5, "y": 8.6, "r": 2.6, "items": ["Predict", "Measure error", "Adjust weights", "Repeat"]}]},
    ],
    "next_topics": ["Activation functions", "Gradient descent", "Backpropagation"],
    "followups": ["What is an activation function?", "What is gradient descent?", "How many layers does ChatGPT have?"],
})


def _generic(question: str) -> dict[str, Any]:
    words = re.sub(r"[^\w\s'-]", " ", question).split()
    center = " ".join(words[:4]) or "Your question"
    return {
        "kind": "answer", "title": "Demo mode: connect a free AI key", "subject": "General", "topic": center[:60], "level": "beginner",
        "summary": ("**This is demo mode.** Without an AI key the companion can only answer its built-in demo topics "
                    "(recursion, supply and demand, photosynthesis, World War II, present perfect, quadratic equations, neural networks).\n\n"
                    "To ask about *anything*, add a free Gemini key to the server's `.env` file (see README) and restart. Nothing here is a real answer to your question."),
        "steps": [{"kind": "explain", "say": "This is demo mode. Add a free AI key to get a real explanation of your question.",
                   "text": "A real answer would be structured like this:",
                   "visual": [{"t": "mindmap", "x": 10, "y": 6, "center": center, "branches": ["What is it?", "How does it work?", "Examples", "Why it matters"]}]}],
        "untracked": True, "next_topics": [], "followups": ["Explain recursion in Python", "Teach me supply and demand", "How does photosynthesis work?"],
    }


QUIZZES: dict[str, list[dict[str, Any]]] = {
    "recursion": [
        {"type": "choice", "q": "What must every recursive function have to stop?", "choices": ["A loop", "A base case", "A global variable", "Two parameters"], "answer": 1, "hint": "When does fact(n) return without calling itself?", "why": "The base case returns directly and ends the chain of calls."},
        {"type": "number", "q": "How many times is fact() called in total when you run fact(5)?", "answer": 5, "unit": "calls", "hint": "fact(5), fact(4), … down to the base case fact(1).", "why": "fact(5)…fact(1): five calls."},
        {"type": "choice", "q": "Which data structure does the computer use to remember unfinished calls?", "choices": ["Queue", "Stack", "Heap", "Hash table"], "answer": 1, "hint": "Last call in, first call out.", "why": "Each call is pushed onto the call stack and popped when it returns."},
        {"type": "short", "q": "Name the error Python raises when recursion goes too deep.", "accept": ["RecursionError", "recursion error", "stack overflow"], "hint": "It contains the word 'Recursion'.", "why": "Python raises RecursionError when the maximum recursion depth is exceeded."},
        {"type": "choice", "q": "sum_list([]) should return 0. What is this case called?", "choices": ["Recursive case", "Base case", "Edge function", "Return loop"], "answer": 1, "hint": "It stops the recursion.", "why": "The empty list is the base case for summing a list recursively."},
    ],
    "supply and demand": [
        {"type": "choice", "q": "If the price of a good rises, what usually happens to the quantity demanded?", "choices": ["It rises", "It falls", "It does not change"], "answer": 1, "hint": "Think of what you do when prices go up.", "why": "The law of demand: higher price, lower quantity demanded."},
        {"type": "choice", "q": "A drought destroys half the wheat harvest. The supply curve for wheat…", "choices": ["shifts left", "shifts right", "does not move"], "answer": 0, "hint": "Less can be offered at every price.", "why": "Lower production means less supply at every price: the curve shifts left."},
        {"type": "number", "q": "Demand: P = 12 − Q, supply: P = 4 + Q. What is the equilibrium quantity?", "answer": 4, "unit": "units", "hint": "Set 12 − Q = 4 + Q.", "why": "12 − Q = 4 + Q → 2Q = 8 → Q = 4."},
        {"type": "choice", "q": "At a price above equilibrium there is a…", "choices": ["shortage", "surplus", "balance"], "answer": 1, "hint": "Sellers offer more than buyers want.", "why": "Quantity supplied exceeds quantity demanded: a surplus."},
    ],
    "photosynthesis": [
        {"type": "choice", "q": "Which gas do plants take in for photosynthesis?", "choices": ["Oxygen", "Carbon dioxide", "Nitrogen", "Hydrogen"], "answer": 1, "hint": "It is in the equation's left side.", "why": "CO₂ is combined with water to build glucose."},
        {"type": "choice", "q": "Where in the cell does photosynthesis happen?", "choices": ["Nucleus", "Mitochondria", "Chloroplasts", "Ribosomes"], "answer": 2, "hint": "The green organelles.", "why": "Chloroplasts contain chlorophyll, which captures light."},
        {"type": "short", "q": "What sugar is produced?", "accept": ["glucose", "C6H12O6"], "hint": "C₆H₁₂O₆", "why": "Glucose stores the captured energy."},
        {"type": "choice", "q": "Why does a plant in a sealed jar in sunlight increase the oxygen level?", "choices": ["It breathes out oxygen at night", "Photosynthesis releases O₂", "Soil releases O₂", "Water evaporates as O₂"], "answer": 1, "hint": "Look at the products.", "why": "Oxygen is a product of photosynthesis."},
    ],
    "quadratic equations": [
        {"type": "number", "q": "Discriminant of x² − 4x + 3 = 0?", "answer": 4, "unit": "", "hint": "b² − 4ac with a=1, b=−4, c=3.", "why": "16 − 12 = 4."},
        {"type": "choice", "q": "If D < 0, how many real roots are there?", "choices": ["0", "1", "2"], "answer": 0, "hint": "You cannot take √ of a negative in real numbers.", "why": "The parabola does not cross the x-axis."},
        {"type": "number", "q": "The larger root of x² − 5x + 6 = 0?", "answer": 3, "unit": "", "hint": "Factor: (x − 2)(x − 3).", "why": "Roots 2 and 3."},
        {"type": "choice", "q": "For x² + bx + c = 0, the product of the roots equals…", "choices": ["−b", "c", "b", "−c"], "answer": 1, "hint": "Vieta's formulas.", "why": "x₁·x₂ = c/a = c."},
    ],
    "neural networks": [
        {"type": "choice", "q": "What does a single neuron compute before its activation?", "choices": ["A sorted list", "A weighted sum plus bias", "A random number", "The error"], "answer": 1, "hint": "z = w·x + b", "why": "Inputs times weights, summed, plus a bias."},
        {"type": "number", "q": "Inputs 3 and 1, weights 0.5 and 2, bias −1. What is z?", "answer": 2.5, "unit": "", "hint": "0.5·3 + 2·1 − 1", "why": "1.5 + 2 − 1 = 2.5."},
        {"type": "choice", "q": "Training mainly changes…", "choices": ["the data", "weights and biases", "the number of classes", "the GPU"], "answer": 1, "hint": "The adjustable numbers.", "why": "Gradient descent updates weights and biases to reduce the loss."},
    ],
    "world war ii": [
        {"type": "choice", "q": "Which invasion started WWII in Europe in 1939?", "choices": ["France", "Poland", "Belgium", "Norway"], "answer": 1, "hint": "September 1939.", "why": "Germany invaded Poland on 1 September 1939."},
        {"type": "number", "q": "In what year did the war end?", "answer": 1945, "unit": "", "tolerance": 0, "hint": "Germany surrendered in May, Japan in September.", "why": "1945."},
        {"type": "choice", "q": "Which organisation was founded after the war to keep peace?", "choices": ["NATO", "League of Nations", "United Nations", "EU"], "answer": 2, "hint": "Founded in 1945.", "why": "The United Nations was founded in 1945."},
    ],
    "present perfect": [
        {"type": "choice", "q": "She ___ her homework already.", "choices": ["finished", "has finished", "have finished", "finish"], "answer": 1, "hint": "she → has", "why": "Present perfect with 'already': has + past participle."},
        {"type": "choice", "q": "I ___ him yesterday.", "choices": ["have seen", "saw", "have saw", "seen"], "answer": 1, "hint": "'Yesterday' is a finished time.", "why": "Finished time → past simple."},
        {"type": "short", "q": "Past participle of 'go'?", "accept": ["gone"], "hint": "go – went – ?", "why": "go – went – gone."},
    ],
}


def _quiz(topic: str) -> dict[str, Any]:
    t = topic.lower()
    for key, qs in QUIZZES.items():
        if key in t or t in key or any(w in t for w in key.split() if len(w) > 5):
            return {"title": f"Quiz: {key.title()}", "topic": key.title(), "subject": "", "questions": copy.deepcopy(qs), "demo": True}
    from .ai import AIError
    raise AIError(f"Demo mode only has quizzes for: {', '.join(k.title() for k in QUIZZES)}. Add a free AI key to quiz any topic.", 400)


SAMPLE_ASSIST = {
    "app": "VS Code — a Python file with an error in the terminal (demo screenshot)",
    "answer": "The loop goes **one step too far**. `range(len(numbers) + 1)` produces 0–5, but the list only has indexes 0–4, so `numbers[5]` raises **IndexError**.",
    "subject": "Programming", "topic": "Python list indexing",
    "targets": [{"label": "Loop runs to len + 1", "box": [0.05, 0.2507, 0.56, 0.0427]}, {"label": "Line that fails", "box": [0.05, 0.296, 0.45, 0.0427]},
                {"label": "The error message", "box": [0.03, 0.885, 0.6, 0.048]}, {"label": "Run again", "box": [0.895, 0.022, 0.085, 0.054]}],
    "steps": [{"text": "Read the error at the bottom: IndexError means an index is outside the list.", "target": 2},
              {"text": "Line 4 is where it fails: numbers[i] with i = 5.", "target": 1},
              {"text": "Fix line 3: change range(len(numbers) + 1) to range(len(numbers)).", "target": 0},
              {"text": "Click Run again to check the average prints.", "target": 3}],
    "teach": "Python list indexing and range()", "caution": "",
}


def respond(task: str, hint: str, files: list[dict[str, str]]) -> dict[str, Any]:
    if task == "quiz":
        return _quiz(hint)
    if task == "assistant":
        if "[sample]" in hint:
            return {**copy.deepcopy(SAMPLE_ASSIST), "demo": True}
        return {"app": "unknown (demo mode)", "answer": "**Demo mode can't read real screenshots.** Add a free Gemini key to the server's `.env` to get real screen help. Try the built-in sample screenshot to see how guidance looks.",
                "subject": "General", "topic": "", "targets": [], "steps": [], "teach": "", "caution": "", "demo": True}
    if task == "milestones":
        g = hint.strip()[:60] or "your goal"
        return {"subject": "", "demo": True, "milestones": [{"title": f"Learn the core ideas of {g}", "topic": g}, {"title": "Work through 3 guided lessons", "topic": g},
                {"title": "Practice with exercises and a quiz", "topic": g}, {"title": "Apply it in a small project or past paper", "topic": g}, {"title": "Review weak areas and retake the quiz", "topic": g}]}
    if "selected on my screen" in hint.lower():  # desktop app in demo mode: show how a selection lesson looks
        out = {**copy.deepcopy(LESSONS[5][1]), "demo": True}
        out["summary"] = "**Demo mode:** without an AI key I can't read your selection, so here is a sample lesson showing how explanations appear on screen. " + out["summary"]
        out["marks"] = [{"box": [0.04, 0.1, 0.92, 0.8], "label": "your selection", "step": 0, "style": "box"}]
        return out
    for pat, lesson in LESSONS:
        if pat.search(hint):
            return {**copy.deepcopy(lesson), "demo": True}
    return {**_generic(hint), "demo": True}
