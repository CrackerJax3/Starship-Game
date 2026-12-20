from .base import Broker, Quote


def make_broker(cfg, reference_price_fn=None) -> Broker:
    if cfg.broker == "paper":
        from .paper import PaperBroker
        return PaperBroker(cfg, reference_price_fn)
    if cfg.broker == "robinhood_api":
        from .robinhood_api import RobinhoodCryptoAPI
        return RobinhoodCryptoAPI(cfg)
    if cfg.broker == "robinhood_mcp":
        from .robinhood_mcp import RobinhoodMCP
        return RobinhoodMCP(cfg)
    raise ValueError(f"unknown broker {cfg.broker!r}")


__all__ = ["Broker", "Quote", "make_broker"]
