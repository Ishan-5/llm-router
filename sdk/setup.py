from setuptools import setup, find_packages

with open("README.md", encoding="utf-8") as f:
    long_description = f.read()

setup(
    name="routewise",
    version="0.6.0",
    description="Client SDK for the routewise cost-aware LLM router",
    long_description=long_description,
    long_description_content_type="text/markdown",
    url="https://github.com/Ishan-5/llm-router",
    project_urls={
        "Documentation": "https://github.com/Ishan-5/llm-router#-sdk",
        "Source": "https://github.com/Ishan-5/llm-router",
        "Issues": "https://github.com/Ishan-5/llm-router/issues",
    },
    author="Ishan-5",
    license="Proprietary",
    keywords=[
        "llm", "router", "routing", "cost", "openai", "groq",
        "openrouter", "gemini", "routewise",
    ],
    packages=find_packages(),
    install_requires=["requests"],
    python_requires=">=3.10",
    classifiers=[
        "Programming Language :: Python :: 3",
        "Programming Language :: Python :: 3.10",
        "License :: Other/Proprietary License",
        "Operating System :: OS Independent",
    ],
)