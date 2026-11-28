"""Minimal valid imported alpha: SMA crossover with a volatility gate (illustrative template).

signal_notional is a weight on the imported signal-notional route (p17, QuantBT 1.1.1): the engine targets
weight x alloc_per_trade (2 000 USD) at the close of the bar where the signal changes, on a 20 000 USD account
at leverage 3. An order of 60 000 USD or more is refused for margin and the run stays flat.
"""

ALPHA_CONTRACT = {
    "schema_version": "research.alpha-source.v1",
    "version": "1.0.0",
    "entrypoint": "generate_signals",
    "timeframes": ["1h", "4h", "1d"],
    "required_columns": ["close"],
    "warmup_bars": 96,
    "determinism": {"seed_required": False},
    "parameter_space": {
        "fast": {"kind": "int_range", "low": 5, "high": 20, "step": 1},
        "slow": {"kind": "int_range", "low": 24, "high": 80, "step": 2},
        "gate": {"kind": "float_range", "low": 0.002, "high": 0.02, "step": 0.002},
        "weight": {"kind": "fixed", "value": 1},
    },
}


class Indicators:
    @staticmethod
    def sma(values, length):
        return sum(values[-length:]) / length

    @staticmethod
    def mean_abs_return(values, length):
        window = values[-(length + 1):]
        total = 0.0
        for index in range(1, len(window)):
            total = total + abs(window[index] / window[index - 1] - 1.0)
        return total / length


def generate_signals(context):
    close = context["history"]["close"]
    parameters = context["parameters"]
    fast = int(parameters["fast"])
    slow = int(parameters["slow"])
    gate = float(parameters["gate"])
    weight = float(parameters["weight"])
    known = close[:-1]
    target = 0.0
    if fast < slow and len(known) > slow:
        if Indicators.mean_abs_return(known, slow) >= gate:
            if Indicators.sma(known, fast) > Indicators.sma(known, slow):
                target = weight
            else:
                target = -weight
    return {"schema_version": "research.imported-signal-notional-output.v1", "signal_notional": target}
