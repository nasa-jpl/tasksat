"""``tasksat`` command and ``python -m tasksat``: run the verifier.

Installed, this folder is the package ``tasksat``. Its modules import each other flat
(``from tasknet_parser import ...``), as they do when run from a checkout, so the
package folder goes on ``sys.path`` first. That keeps one code path for both uses.
"""
import os
import sys


def main(argv=None):
    here = os.path.dirname(os.path.abspath(__file__))
    if here not in sys.path:
        sys.path.insert(0, here)
    import tasknet_verifier
    tasknet_verifier.cli(argv)


if __name__ == "__main__":
    main()
