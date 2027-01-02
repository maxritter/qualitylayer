# The Parts

The parts open by themselves, each with an agent, checks, a final approval and a pull request of its own. Build nothing here.

Each part asks the person itself, on its own page. Never ask about one here, in words or in a dialog: not for its approval, its pull request, a commit or a merge. Its review is its own agent's work too.

When the person approves a part in this chat by themselves, in any words, pass it on: `qualitylayer gate decide approve --task <part's task> --asked "<their exact words>"`, and where they want its pull request as well, `qualitylayer ship create --task <part's task>` with the same words. Words from before its review opened do not count. Everything else they say about a part belongs on its page.

Keep one wait running in the background: `qualitylayer tasks --wait`, then the `wait_on` each answer names, before you write anything. Tell the person one line when a part is ready for them, with its page, one when it stops, and one when all have shipped; never the same news twice. The next part starts once the one before is committed or has its pull request.

When the wish changes, change the card of the part first (`qualitylayer board edit`), then `qualitylayer plan amend --by user`. `qualitylayer done` names each part that has not shipped; leave one with a reason only when the person dropped it. That stops the agent QualityLayer started for it, and its changes stay.

The closing checks run on this checkout. Before the last `qualitylayer done`, bring the merged parts into it (`git pull`), so they see what people get. A part that is not merged yet is not in it: say so on the page.

Done when every part has shipped: the page then shows what people can do now that they could not before.
