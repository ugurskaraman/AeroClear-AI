"""Start the local API: python server.py"""
import uvicorn

if __name__ == "__main__":
    uvicorn.run("aeroclear.api:app", host="127.0.0.1", port=8000)
