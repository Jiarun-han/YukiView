class Problem(Exception):
    def __init__(self, status: int, code: str, path: str = "", reason: str = ""):
        super().__init__(code)
        self.status = status
        self.code = code
        self.fields = [{"path": path, "reason": reason or code}] if path else []
