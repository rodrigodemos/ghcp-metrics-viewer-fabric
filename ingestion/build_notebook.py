"""Build deterministic notebook and resource zip locally. Never calls Fabric."""
from pathlib import Path
import zipfile

import nbformat

ROOT = Path(__file__).resolve().parent
notebook = nbformat.v4.new_notebook(
    metadata={
        "kernelspec": {"display_name": "Synapse PySpark", "language": "python", "name": "synapse_pyspark"},
        "language_info": {"name": "python"},
        "description": "Bind a schema-enabled default Lakehouse and reviewed Environment before execution.",
    },
    cells=[
        nbformat.v4.new_markdown_cell(
            "# Copilot metrics ingestion\n"
            "Deployment and execution require separate authorization. Direct/manual/reference notebook runs are rejected; "
            "trigger only the reviewed concurrency-one pipeline, including for manual backfill. Attach the schema-enabled default Lakehouse, "
            "a reviewed Environment with requests and PyJWT[crypto], and built-in resources "
            "`metrics_fabric.zip` plus your private `config.json`. No output is checked in."
        ),
        nbformat.v4.new_code_cell(
            'config_resource = "config.json"\nstart_day = ""\nend_day = ""\n',
            metadata={"tags": ["parameters"]},
        ),
        nbformat.v4.new_code_cell(
            "import json\nimport sys\nfrom pathlib import Path\n"
            "import notebookutils\n\n"
            "resource_root = Path(notebookutils.nbResPath) / 'builtin'\n"
            "if Path(config_resource).name != config_resource:\n"
            "    raise ValueError('config_resource must be a built-in resource filename')\n"
            "sys.path.insert(0, str(resource_root / 'metrics_fabric.zip'))\n"
            "from metrics_fabric.fabric import run\n\n"
            "config = json.loads((resource_root / config_resource).read_text(encoding='utf-8'))\n"
            "if config.get('configured') is not True:\n"
            "    raise ValueError('Review and bind a real private configuration before execution')\n"
            "result = run(spark, notebookutils, config, start_day, end_day)\n"
            "print(json.dumps(result, sort_keys=True))\n",
        ),
    ],
)
for index, cell in enumerate(notebook.cells):
    cell.id = f"copilot-metrics-{index}"
nbformat.validate(notebook)
target = ROOT / "notebooks" / "copilot_metrics.ipynb"
target.parent.mkdir(parents=True, exist_ok=True)
nbformat.write(notebook, target)
artifacts = ROOT / "artifacts"
artifacts.mkdir(exist_ok=True)
with zipfile.ZipFile(artifacts / "metrics_fabric.zip", "w", zipfile.ZIP_DEFLATED) as archive:
    for source in sorted((ROOT / "metrics_fabric").glob("*.py")):
        entry = zipfile.ZipInfo(f"metrics_fabric/{source.name}", date_time=(2026, 1, 1, 0, 0, 0))
        entry.compress_type = zipfile.ZIP_DEFLATED
        archive.writestr(entry, source.read_bytes())
print("Validated notebook: ingestion/notebooks/copilot_metrics.ipynb (empty outputs, no execution)")
print("Built local resource: ingestion/artifacts/metrics_fabric.zip")
