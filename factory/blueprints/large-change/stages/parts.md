# The Parts

The parts open by themselves, each with an agent, checks, a final approval and a pull request of its own. Build nothing here. Run the `wait_on` command each `qualitylayer tasks --wait` answers with, in the background, and tell the person in a sentence when a part needs them.

When the wish changes, change the card of the part first (`qualitylayer board edit`), then `qualitylayer plan amend --by user`. `qualitylayer done` names each part that has not shipped; leave one with a reason only when the person dropped it. Done when every part has shipped: the page then shows what people can do now that they could not before.
