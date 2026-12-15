from pathlib import Path

import nbformat


def test_notebook_has_parameters_and_no_execution_or_remote_spark_reads():
    notebook = nbformat.read(Path(__file__).parents[1] / "notebooks" / "copilot_metrics.ipynb", as_version=4)
    nbformat.validate(notebook)
    code = [cell for cell in notebook.cells if cell.cell_type == "code"]
    assert "parameters" in code[0].metadata.tags
    for cell in code:
        assert cell.execution_count is None and not cell.outputs
        compile(cell.source, "<notebook>", "exec")
        assert "spark.read.json('http" not in cell.source
    assert "defaultLakehouseId" not in notebook.metadata
